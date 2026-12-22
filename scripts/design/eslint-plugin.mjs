import namedColors from "color-name";

const colorLiteral = /#[\da-f]{3,4}\b|#[\da-f]{6}(?:[\da-f]{2})?\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i;
const colorProperty = /color|^(?:background|fill|stroke|border|outline|shadow)$/i;
const legacyClass = /(?:^|\s)(?:btn|icon-btn|shell-icon-btn|glass-dot-btn|hm-tabs?|kind-chip|auth-chip|pin-chip|tag-chip|menu-item|menu-sep|more-menu|quiet-select|title-input|avatar-img|ui-dialog-[\w-]+|ui-tooltip(?:-[\w-]+)?)(?=\s|$)/;
const nativeControls = new Set(["button", "input", "textarea", "select", "dialog"]);
const blockingDialogs = new Set(["alert", "confirm", "prompt"]);

function unwrap(node) {
  while (node && ["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"].includes(node.type)) {
    node = node.expression;
  }
  return node;
}

function nameOf(node) {
  if (node?.type === "Identifier" || node?.type === "JSXIdentifier") return node.name;
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  return undefined;
}

function resolveVariable(context, node) {
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const binding = scope.set.get(node.name);
    if (binding) return binding;
    scope = scope.upper;
  }
  return undefined;
}

function isCustomProperties(context, node, seen = new Set()) {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  const nextSeen = new Set(seen).add(node);
  if (node.type === "ObjectExpression") {
    return node.properties.every(property => property.type === "SpreadElement"
      ? isCustomProperties(context, property.argument, nextSeen)
      : property.kind === "init" && (!property.computed || property.key.type === "Literal")
        && nameOf(property.key)?.startsWith("--"));
  }
  if (node.type === "Identifier") {
    const binding = resolveVariable(context, node);
    if (node.name === "undefined" && !binding?.defs.length) return true;
    const definition = binding?.defs[0];
    return definition?.type === "Variable" && definition.parent.kind === "const"
      && binding.references.every(reference => !reference.isWrite() || reference.init)
      && isCustomProperties(context, definition.node.init, nextSeen);
  }
  if (node.type === "ConditionalExpression") {
    return isCustomProperties(context, node.consequent, nextSeen) && isCustomProperties(context, node.alternate, nextSeen);
  }
  return node.type === "Literal" && node.value === null;
}

function classLiterals(context, node, visit, seen = new Set()) {
  node = unwrap(node);
  if (!node || seen.has(node)) return;
  seen.add(node);
  const scan = child => classLiterals(context, child, visit, seen);
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") visit(node, node.value);
      break;
    case "Identifier": {
      const definition = resolveVariable(context, node)?.defs[0];
      if (definition?.type === "Variable") scan(definition.node.init);
      break;
    }
    case "TemplateLiteral":
      for (const part of node.quasis) visit(part, part.value.cooked ?? "");
      for (const entry of node.expressions) scan(entry);
      break;
    case "CallExpression":
      for (const arg of node.arguments) scan(arg);
      break;
    case "ArrayExpression":
      for (const item of node.elements) scan(item);
      break;
    case "ObjectExpression":
      for (const property of node.properties) {
        const key = !property.computed && nameOf(property.key);
        if (key) visit(property.key, key);
      }
      break;
    case "ConditionalExpression":
      scan(node.consequent);
      scan(node.alternate);
      break;
    case "LogicalExpression":
    case "BinaryExpression":
      scan(node.left);
      scan(node.right);
      break;
  }
}

function rule(message, create, options = false) {
  return {
    meta: { schema: options ? [{ type: "object", properties: { catalogue: { type: "boolean" } }, additionalProperties: false }] : [],
      messages: { invalid: message } },
    create(context) {
      return create(context, node => context.report({ node, messageId: "invalid" }));
    },
  };
}

const plugin = {
  meta: { name: "design-system" },
  rules: {
    "no-inline-style": rule("Inline style may set only CSS custom properties.", (context, report) => ({
      JSXAttribute(node) {
        if (nameOf(node.name) !== "style") return;
        if (node.value?.type !== "JSXExpressionContainer" || !isCustomProperties(context, node.value.expression)) report(node);
      },
    })),
    "no-raw-color": rule("Use a design token for color.", (_context, report) => {
      function check(node, value) {
        let parent = node.parent;
        while (parent && ["TemplateLiteral", "TSAsExpression", "TSSatisfiesExpression", "JSXExpressionContainer", "ConditionalExpression"].includes(parent.type)) {
          parent = parent.parent;
        }
        const property = parent?.type === "Property" ? nameOf(parent.key)
          : parent?.type === "JSXAttribute" ? nameOf(parent.name)
          : parent?.type === "VariableDeclarator" ? nameOf(parent.id)
          : undefined;
        if (["href", "id", "htmlFor", "clipPath", "mask"].includes(property)) return;
        if (colorLiteral.test(value) || (colorProperty.test(property ?? "") && Object.hasOwn(namedColors, value.toLowerCase()))) report(node);
      }
      return {
        Literal(node) { if (typeof node.value === "string") check(node, node.value); },
        TemplateElement(node) { check(node, node.value.raw); },
      };
    }),
    "icon-props": rule("Lucide icons use size 14, 16, or 20 and inherit stroke width.", (context, report) => ({
      JSXOpeningElement(node) {
        const name = node.name.type === "JSXMemberExpression" ? node.name.object : node.name;
        if (name.type !== "JSXIdentifier") return;
        const binding = resolveVariable(context, name)?.defs[0];
        const lucide = binding?.type === "ImportBinding" && binding.parent.source.value === "lucide-react";
        if (!lucide && !/Icon$/.test(name.name)) return;
        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute") continue;
          const attr = nameOf(attribute.name);
          if (attr === "strokeWidth" && context.options[0]?.catalogue && binding?.node.imported?.name === "LucideProvider") continue;
          if (attr === "strokeWidth") report(attribute);
          if (attr === "size") {
            const value = attribute.value?.type === "JSXExpressionContainer" ? unwrap(attribute.value.expression) : attribute.value;
            if (value?.type !== "Literal" || ![14, 16, 20].includes(Number(value.value))) report(attribute);
          }
        }
      },
    }), true),
    "use-components": rule("Use a design catalogue component instead of this control or legacy class.", (context, report) => {
      const catalogue = context.options[0]?.catalogue;
      return {
        JSXOpeningElement(node) {
          if (catalogue) return;
          if (node.name.type === "JSXIdentifier" && nativeControls.has(node.name.name)) report(node.name);
          if (node.attributes.some(attr => attr.type === "JSXAttribute" && nameOf(attr.name) === "popover")) report(node);
        },
        JSXAttribute(node) {
          if (nameOf(node.name) !== "className") return;
          classLiterals(context, node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value, (part, classes) => {
            if (legacyClass.test(classes) || (!catalogue && /(?:^|\s)ds-[\w-]+/.test(classes))) report(part);
          });
        },
      };
    }, true),
    "no-blocking-dialogs": rule("Use Dialog or useConfirm for user interaction.", (context, report) => ({
      MemberExpression(node) {
        if ((!node.computed || node.property.type === "Literal") && blockingDialogs.has(nameOf(node.property))
          && ["window", "self", "globalThis", "global"].includes(nameOf(node.object))) report(node);
      },
      Identifier(node) {
        if (!blockingDialogs.has(node.name)) return;
        const reference = context.sourceCode.getScope(node).references.find(ref => ref.identifier === node);
        if (reference?.isRead() && !reference.resolved?.defs.length) report(node);
      },
      VariableDeclarator(node) {
        if (node.id.type === "ObjectPattern" && ["window", "self", "globalThis", "global"].includes(nameOf(unwrap(node.init)))) {
          for (const property of node.id.properties) {
            if (blockingDialogs.has(nameOf(property.key))) report(property);
          }
        }
      },
    })),
  },
};

export function designEslint(files, { catalogue = false } = {}) {
  return {
    files,
    plugins: { "design-system": plugin },
    rules: {
      "design-system/no-inline-style": "error",
      "design-system/no-raw-color": "error",
      "design-system/icon-props": ["error", { catalogue }],
      "design-system/use-components": ["error", { catalogue }],
      "design-system/no-blocking-dialogs": "error",
    },
  };
}

export default plugin;
