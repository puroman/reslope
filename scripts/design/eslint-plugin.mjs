import namedColors from "color-name";

const colorLiteral = /(?<!\w)#(?:[\da-f]{3,4}|[\da-f]{6}(?:[\da-f]{2})?)(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i;
const colorProperty = /color|^(?:background|fill|stroke|border|outline|shadow)$/i;
/** What a phone's style, and the systems' own parts, call a type step or a corner. */
const sizeProperty = /^(?:fontSize|lineHeight|letterSpacing|cornerRadi(?:us|i)|border\w*Radius)$/;
/** What a phone's style, and the systems' own parts, call space, motion and how much one sees of something. */
const spaceProperty = /^(?:padding|margin)\w*$|^(?:gap|rowGap|columnGap|spacing|spacedBy|contentPadding)$/, motionProperty = /^(?:duration|delay|stiffness|damping|mass)$/;
const phoneIcon = /^(?:Surface|Native)?Icon$/, iconSteps = [16, 20, 24], typedOpacity = /(?:^|[\s:])opacity-(?!(?:0|60|64|80|100)(?![\w.]))[\d[]/;
const typedSize = /\b(?:font-size|line-height|letter-spacing|border-radius)\s*:[^;]*?\d(?:px|rem|em)\b/;
/** Classes that take a color, a type step or a corner, with a value in brackets or a color of Tailwind's own. */
const typedClass = new RegExp(`(?:^|[\\s:!-])(?:${[
  "(?:text|leading|tracking|font|rounded(?:-[a-z]{1,2})?)-\\[(?!(?:length:)?(?:inherit|[\\d.]+em)\\]|color-mix\\(in_\\w+,var)", "text-[\\w-]+/\\[",
  "(?:bg|border(?:-[a-z])?|outline|ring|shadow|fill|stroke|accent|caret|decoration|divide|from|via|to)-\\[(?:#|[a-z]+\\()",
  "(?:bg|text|border(?:-[a-z])?|outline|ring|shadow|fill|stroke|accent|caret|decoration|divide|from|via|to)-(?:white|black|(?:slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d+)(?![\\w-])",
  "\\[(?:color|background|font|line-height|letter-spacing|border-radius)[\\w-]*:(?!inherit\\])",
].join("|")})`);
/** What lies over a page or an artifact, and a fill through which neither can be seen. What covers the whole screen has nothing beside it. */
const overPage = /(?:^|[\s:])!?fixed(?![\w-])/, wholeScreen = /(?:^|[\s:])!?inset-0(?![\w-])/;
const solidFill = /(?:^|\s)(?:(?!solid:)[^\s:]+:)*!?bg-(?:background|card|muted|popover|sidebar|accent|\(--(?:background|card|muted|popover|sidebar|accent)\))(?![\w/-])/;
/** A glass of its own beside the ones of the tokens. `bg-(--glass-…)` and `var(--blur…)` are those. */
const ownGlass = /(?:^|\s)(?:(?!hover:|active:)[^\s:]+:)*!?(?:bg-(?:background|card|muted|popover|sidebar)\/|backdrop-(?:blur|saturate|brightness|contrast)-|\[backdrop-filter:(?!var\(--blur|none))/;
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

/** Whether a size is written here as a number, also in a constant or in one branch. `size / 2` follows something else and is none. */
function isTypedSize(context, node, seen = new Set()) {
  node = unwrap(node);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  const typed = child => isTypedSize(context, child, seen);
  switch (node.type) {
    case "Literal": return typeof node.value === "number" ? node.value !== 0 : typeof node.value === "string" && /^-?\d*\.?\d+(?:px|rem|em)?$/.test(node.value);
    case "UnaryExpression": return typed(node.argument);
    case "BinaryExpression": return typed(node.left) && typed(node.right);
    case "LogicalExpression": return typed(node.left) || typed(node.right);
    case "ConditionalExpression": return typed(node.consequent) || typed(node.alternate);
    case "ObjectExpression": return node.properties.some(property => property.type === "Property" && typed(property.value));
    case "Identifier": {
      const definition = resolveVariable(context, node)?.defs[0];
      return definition?.type === "Variable" && definition.node.id.type === "Identifier" && typed(definition.node.init);
    }
    default: return false;
  }
}

function rule(message, create, option) {
  return {
    meta: { schema: option ? [{ type: "object", properties: { [option]: { type: "boolean" } }, additionalProperties: false }] : [],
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
    "no-raw-size": rule("Use a type step or a corner of the design system.", (context, report) => {
      const text = (node, value) => { if (typedSize.test(value)) report(node); };
      return {
        Property(node) {
          const name = !node.computed && nameOf(node.key), call = node.parent.parent;
          const font = name === "size" && call?.type === "CallExpression" && nameOf(call.callee) === "font";
          if (node.parent.type === "ObjectExpression" && (font || sizeProperty.test(name)) && isTypedSize(context, node.value)) report(node);
        },
        JSXAttribute(node) {
          if (sizeProperty.test(nameOf(node.name)) && isTypedSize(context, node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value)) report(node);
        },
        Literal(node) { if (typeof node.value === "string") text(node, node.value); },
        TemplateElement(node) { text(node, node.value.raw); },
      };
    }),
    "native-steps": rule("Use spaceStep(), motion and seen of the phone's theme, an icon of 16, 20 or 24, and opacity-60 (pressed), opacity-80 (a filled one pressed) or opacity-64 (disabled).", (context, report) => {
      const typed = node => isTypedSize(context, node);
      const text = (node, value) => { if (typedOpacity.test(value)) report(node); };
      return {
        Property(node) {
          const name = !node.computed && nameOf(node.key), steps = name === "opacity" && unwrap(node.value);
          if (node.parent.type !== "ObjectExpression") return;
          if ((spaceProperty.test(name) || motionProperty.test(name)) && typed(node.value)) report(node);
          if (steps && context.sourceCode.getText(steps).match(/(?<![\w.])(?:0?\.\d+|\d+)(?![\w.])/g)?.some(value => ![0, 1].includes(Number(value))) && ["Literal", "ConditionalExpression", "LogicalExpression"].includes(steps.type)) report(node);
        },
        CallExpression(node) {
          const name = nameOf(node.callee.type === "MemberExpression" ? node.callee.property : node.callee);
          if (["duration", "delay", "padding"].includes(name) && node.arguments.some(typed)) report(node);
          // Without a second argument it takes the library's own time.
          if (name === "withTiming" && node.arguments.length < 2) report(node);
        },
        JSXOpeningElement(node) {
          if (!phoneIcon.test(nameOf(node.name))) return;
          for (const attribute of node.attributes) {
            if (attribute.type !== "JSXAttribute" || nameOf(attribute.name) !== "size" || attribute.value?.type !== "JSXExpressionContainer") continue;
            const value = unwrap(attribute.value.expression), each = value.type === "ConditionalExpression" ? [value.consequent, value.alternate] : [value];
            if (each.some(part => part.type === "Literal" && !iconSteps.includes(part.value))) report(attribute);
          }
        },
        Literal(node) { if (typeof node.value === "string") text(node, node.value); },
        TemplateElement(node) { text(node, node.value.raw); },
      };
    }),
    "no-raw-class": rule("Use a color, a type step or a corner of the design system in this class.", (_context, report) => ({
      Literal(node) { if (typeof node.value === "string" && typedClass.test(node.value)) report(node); },
      TemplateElement(node) { if (typedClass.test(node.value.raw)) report(node); },
    })),
    "see-through": rule("A panel over a page lets it through: use panelSurface or overlaySurface, and only the --glass and --blur tokens.", (context, report) => {
      const check = (node, parts) => {
        const all = parts.map(([, text]) => text).join(" ");
        if (overPage.test(all) && !wholeScreen.test(all)) for (const [part, text] of parts) if (solidFill.test(text)) report(part);
      };
      /** The parts of one `cn(...)` belong to one element. */
      const inCall = node => { for (let at = node.parent; at; at = at.parent) if (at.type === "CallExpression" && nameOf(at.callee) === "cn") return true; return false; };
      const text = (node, value) => {
        if (ownGlass.test(value)) report(node);
        if (!inCall(node)) check(node, [[node, value]]);
      };
      return {
        CallExpression(node) {
          if (nameOf(node.callee) !== "cn" || inCall(node)) return;
          const parts = [];
          classLiterals(context, node, (part, value) => parts.push([part, value]));
          check(node, parts);
        },
        Literal(node) { if (typeof node.value === "string") text(node, node.value); },
        TemplateElement(node) { text(node, node.value.raw); },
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
    }), "catalogue"),
    "use-components": rule("Use a design catalogue component instead of this control or ds class.", (context, report) => {
      if (context.options[0]?.catalogue) return {};
      return {
        JSXOpeningElement(node) {
          if (node.name.type === "JSXIdentifier" && nativeControls.has(node.name.name)) report(node.name);
          if (node.attributes.some(attr => attr.type === "JSXAttribute" && nameOf(attr.name) === "popover")) report(node);
        },
        JSXAttribute(node) {
          if (nameOf(node.name) !== "className") return;
          classLiterals(context, node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value, (part, classes) => {
            if (/(?:^|\s)ds-[\w-]+/.test(classes)) report(part);
          });
        },
      };
    }, "catalogue"),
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
    "no-marketing": rule("The marketing kit is for the website. Use the design catalogue in the apps.", (_context, report) => {
      const check = (node, value) => { if (/(?:^|[\s"'`.])mkt-[\w-]|--mkt-/.test(value)) report(node); };
      const source = node => { if (node.source && /(?:^|\/)(?:marketing(?:\.css)?$|website\/)/.test(node.source.value)) report(node); };
      return {
        ImportDeclaration: source, ExportNamedDeclaration: source, ExportAllDeclaration: source, ImportExpression: source,
        Literal(node) { if (typeof node.value === "string") check(node, node.value); },
        TemplateElement(node) { check(node, node.value.raw); },
      };
    }),
    "no-drawn-app": rule("The website shows the app itself: LiveApp, or a Shot that website/pictures.mts takes. It never draws or imports it.", (context, report) => {
      const { kit } = context.options[0] ?? {};
      const source = node => { if (node.source && /^@reslope\/|(?:^|\/)(?:apps|packages)\//.test(node.source.value)) report(node); };
      return {
        ImportDeclaration: source, ExportNamedDeclaration: source, ExportAllDeclaration: source, ImportExpression: source,
        JSXOpeningElement(node) {
          const name = nameOf(node.name);
          if (name === "svg" || name === "canvas") report(node);
          if (kit) return;
          const src = node.attributes.find(attribute => attribute.type === "JSXAttribute" && nameOf(attribute.name) === "src");
          if (name === "iframe" || name === "source" || name === "img" && nameOf(src?.value) !== "icon.svg") report(node);
        },
        JSXAttribute(node) {
          if (nameOf(node.name) !== "className") return;
          classLiterals(context, node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value, (part, classes) => {
            if (/(?:^|\s)ds-[\w-]+/.test(classes)) report(part);
          });
        },
      };
    }, "kit"),
  },
};

/** The parts of the marketing kit stay on the website. */
export function appEslint(files) {
  return { files, plugins: { "design-system": plugin }, rules: { "design-system/no-marketing": "error" } };
}

/** The website. Its `kit` is the one file that may show pictures and frames. */
export function websiteEslint(files, { kit = false } = {}) {
  return {
    files,
    plugins: { "design-system": plugin },
    rules: { "design-system/no-drawn-app": ["error", { kit }], "design-system/icon-props": "error", "design-system/no-blocking-dialogs": "error" },
  };
}

export function designEslint(files, { catalogue = false } = {}) {
  return {
    files,
    plugins: { "design-system": plugin },
    rules: {
      "design-system/no-inline-style": "error",
      "design-system/see-through": "error",
      "design-system/no-raw-color": "error",
      "design-system/no-raw-size": "error",
      "design-system/icon-props": ["error", { catalogue }],
      "design-system/use-components": ["error", { catalogue }],
      "design-system/no-blocking-dialogs": "error",
    },
  };
}

/** The rules for the window of the desktop app, which builds its few controls itself: test/design-gallery/desktop.test.mts holds them to the catalogue. */
export function desktopEslint(files) {
  return {
    files,
    plugins: { "design-system": plugin },
    rules: { "design-system/see-through": "error", "design-system/no-blocking-dialogs": "error" },
  };
}

/** What holds for all code: no color, type step or corner is typed in. */
export function sharedEslint(files, ignores = []) {
  return {
    files,
    ignores,
    plugins: { "design-system": plugin },
    rules: { "design-system/no-raw-color": "error", "design-system/no-raw-size": "error", "design-system/no-raw-class": "error" },
  };
}

/** The rules for React Native, whose styles are objects and classes and whose controls are not a browser's. */
export function phoneEslint(files) {
  return { files, plugins: { "design-system": plugin }, rules: { "design-system/native-steps": "error" } };
}

export default plugin;
