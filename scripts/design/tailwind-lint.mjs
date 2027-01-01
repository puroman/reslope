import tailwind from "eslint-plugin-better-tailwindcss";

/* Classes without a Tailwind meaning that components carry on purpose, because a stylesheet, a script or a test
   selects them. Add an area here for a new kind of hook. Never add a word that starts a Tailwind class, such as
   `place` or `overflow`: its typos would pass. Name those hooks in full in the second list.
   test/design-lint.test.ts finds the entries that nothing uses any more. */
export const hookAreas = [
  "account", "activity", "agent", "app", "artifact", "avatar", "brand", "claim", "command", "comment", "comparison",
  "discussion", "ds", "fs", "home", "indicator", "is", "lib", "love", "package", "page", "peek", "progressive",
  "quick", "reader", "scope", "sharing", "skip", "thread", "token", "unified", "upload", "ver", "version",
];
export const hookNames = [
  "auth-(?:menu|slot)", "data-freshness-label", "inline-upload-feedback", "place-(?:card|return)", "prose", "show",
  "spin", "toast",
  // The edges of the comment panel that can be dragged.
  "[nesw]|[ns][ew]",
];

const paletteColor = "(?:slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d+";
const size = "[^\\]]*\\d(?:px|rem)(?:\\b|_)";
/* A size in em or `inherit` follows the text around it, and black or white in a shadow is shade: both may stay. */
const spacing = "(?:[pm][trblxyse]?|gap(?:-[xy])?|space-[xy])";
const box = "(?:(?:min-|max-)?(?:w|h|size)|top|left|right|bottom|inset(?:-[xy])?|start|end|basis|translate(?:-[xyz])?)";
const property = "(?:(?:padding|margin|inset)(?:-[a-z]+)*|(?:row-|column-)?gap|(?:min-|max-)?(?:width|height|inline-size|block-size)|top|left|right|bottom|flex-basis|translate)";
const restrict = [
  { pattern: `(?:^|:)!?(?:bg|text|border(?:-[a-z])?|divide|outline|ring|ring-offset|fill|stroke|accent|caret|decoration|placeholder|shadow|inset-shadow|inset-ring|drop-shadow|text-shadow|from|via|to)-(?:black|white|${paletteColor})(?![\\w-])|--color-${paletteColor}`,
    message: "Use a color of the design system, not one of Tailwind's own." },
  { pattern: `(?:^|:)!?(?:(?:text|leading|tracking|rounded(?:-[a-z]{1,2})?)-\\[${size}|text-[^\\s/]+/\\[${size}|\\[(?:font|font-size|line-height|letter-spacing|border(?:-[a-z]+)*-radius):${size})`,
    message: "Use a text step or a corner of the theme in tailwind.css." },
  { pattern: `(?:^|:)!?-?(?:(?:${spacing}|${box})-\\[|\\[${property}:)${size}`,
    message: "Use the spacing scale or a named dimension in the theme." },
];
const hooks = [`^(?:${hookAreas.join("|")})(?:-[a-z]+)*$`, `^(?:${hookNames.join("|")})$`];

/* A constant can hold classes or any other text. Classes give themselves away by a token such as
   `gap-2`, `w-[10px]`, `p-(--x)`, `[&>svg]:` or `text-foreground`. */
const classToken = /(?:^|[\s"'`:!])-?(?:[a-z]+(?:-[a-z]+)*-(?:\d+(?:\.\d+)?(?:\/\S+)?!?(?=[\s"'`]|$)|\[|\()|\[&|(?:bg|border|flex|font|grid|items|justify|text)-[a-z]+(?=[\s"'`]|$))/;
const holdsText = new Set(["Literal", "TemplateLiteral", "ArrayExpression", "ObjectExpression", "ConditionalExpression",
  "LogicalExpression", "BinaryExpression", "TSAsExpression", "TSSatisfiesExpression"]);

const classProp = /[cC]lassName$/;
const classBinding = /[cC]lass(?:es|Name)?$/;
const scaleToken = new RegExp(`^(?:(?:${spacing}|${box})-\\d|[a-z]+-${paletteColor})`);

// Lists of identifiers (e.g. theme keys) can contain words like "bg-active".
// Look for class syntax within an item before treating the list as utilities.
function looksLikeClasses(context, node) {
  while (node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression") node = node.expression;
  if (!holdsText.has(node?.type)) return false;
  if (node.type === "ArrayExpression" && node.elements.every(item =>
    typeof item?.value === "string" && /^[a-z][a-z0-9-]*$/.test(item.value) && !scaleToken.test(item.value))) return false;
  const text = context.sourceCode.getText(node);
  return classToken.test(text) && !/<[a-z]/i.test(text) && !/[cC]lassName["']?\s*:/.test(text);
}

const classCall = /^(?:cn|clsx|classNames|cva)$/;

/* The plugin skips a logical expression's left operand, even when it supplies the
   class string. Walk only value positions, so a comparison or a test stays text. */
function missingClass(context, literal) {
  let node = literal;
  let left = false;
  for (let parent = node.parent; parent; node = parent, parent = parent.parent) {
    switch (parent.type) {
      case "LogicalExpression":
        left ||= parent.left === node;
        break;
      case "ConditionalExpression":
        if (parent.test === node) return false;
        break;
      case "Property":
        if (parent.value === node && classProp.test(parent.key.name ?? parent.key.value)) return true;
        break;
      case "JSXAttribute": return left && classProp.test(parent.name.name);
      case "CallExpression": return left && classCall.test(parent.callee.name);
      case "VariableDeclarator": return left && (classBinding.test(parent.id.name) || looksLikeClasses(context, parent.init));
      case "ExportDefaultDeclaration": return left && looksLikeClasses(context, parent.declaration);
      case "ReturnStatement": case "ArrowFunctionExpression": return looksLikeClasses(context, literal);
      case "JSXExpressionContainer": case "TSAsExpression": case "TSSatisfiesExpression":
      case "ArrayExpression": case "ObjectExpression": case "TemplateLiteral":
        break;
      default: return false;
    }
  }
  return false;
}

const rules = Object.fromEntries(["no-unknown-classes", "no-conflicting-classes", "no-duplicate-classes", "no-restricted-classes"].map(name => {
  const rule = tailwind.rules[name];
  return [name, { ...rule, create(context) {
    const { VariableDeclarator: checkConstant, ...listeners } = rule.create(context);
    // Present a missed string as a direct attribute, keeping the original source locations.
    function checkString(node) {
      if (!missingClass(context, node)) return;
      listeners.JSXOpeningElement({ attributes: [{
        type: "JSXAttribute", name: { type: "JSXIdentifier", name: "className" },
        value: { type: "JSXExpressionContainer", expression: node },
      }] });
    }
    return { ...listeners,
      Literal(node) { if (typeof node.value === "string") checkString(node); },
      TemplateLiteral(node) { listeners.TemplateLiteral?.(node); checkString(node); },
      VariableDeclarator(node) {
        if (classBinding.test(node.id.name) || looksLikeClasses(context, node.init)) checkConstant(node);
      },
      ExportDefaultDeclaration(node) {
        if (looksLikeClasses(context, node.declaration)) listeners.ExportDefaultDeclaration(node);
      },
    };
  } }];
}));

const strings = { type: "strings" };
const values = { type: "objectValues" };

/** Checks class strings in attributes, constants, `cn()` and `cva()` against the Tailwind theme in `entryPoint`. */
export function tailwindEslint(files, entryPoint = "apps/web/src/tailwind.css") {
  return {
    files,
    plugins: { tailwind: { meta: { name: "tailwind" }, rules } },
    settings: {
      "better-tailwindcss": {
        entryPoint,
        selectors: { extends: [
          // The plugin needs both: the first reads a="…", the second a={…}.
          { kind: "attribute", name: ".*ClassName" },
          { kind: "attribute", name: ".*ClassName", match: [strings] },
          { kind: "variable", name: ".*", match: [strings, values] },
        ] },
      },
    },
    rules: {
      "tailwind/no-unknown-classes": ["error", { ignore: hooks }],
      "tailwind/no-conflicting-classes": "error",
      "tailwind/no-duplicate-classes": "error",
      "tailwind/no-restricted-classes": ["error", { restrict }],
    },
  };
}
