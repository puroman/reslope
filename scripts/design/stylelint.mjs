import lint from "stylelint";

const space = "/^(?:gap|row-gap|column-gap|padding|margin)(?:-|$)/";
const motion = "/^(?:transition|animation)-(?:duration|delay|timing-function)$/";
const typography = "/^(?:font(?:-(?!variant-numeric$)[a-z-]+)?|line-height|letter-spacing)$/";
const measurements = [typography, "font-variant-numeric", "/radius$/", motion, space];
const tokenProperties = [
  "/color$/", "/^(?:background(?:-image)?|fill|stroke)$/",
  ...measurements, "/shadow$/", "z-index",
];
const measurement = "/(?:^|[\\s(,*/+-])(?:\\d+\\.?\\d*|\\.\\d+)(?:px|rem|em|ch|ex|vh|vw|dvh|dvw|svh|svw|lvh|lvw|cm|mm|in|pt|pc|q|%)\\b/i";

const rawMotion = [
  "/(?:^|[\\s(,])(?!(?:0ms|0s)\\b)(?:\\d+\\.?\\d*|\\.\\d+)(?:ms|s)\\b/i",
  "/\\b(?:cubic-bezier|steps|linear)\\(/",
  "/(?:^|[\\s,])ease(?:-in|-out|-in-out)?(?:[\\s,]|$)/",
];

const structuralValues = [
  "0", "auto", "inherit", "currentColor", "transparent", "none", "initial", "unset", "linear", "linear,",
  "/^var\\(--[\\w-]+\\),$/",
  "/^(?:calc|env|color-mix|linear-gradient)\\(.*(?:var\\(--|safe-area-inset-).+\\)$/",
];

const MARKETING = "design-system/no-marketing", COLORS = "design-system/marketing-colors", GLASS = "design-system/see-through";
/** A surface that is mixed by hand with what lies behind it, and a blur that is not one of the tokens. */
const ownGlass = /color-mix\([^()]*var\(--(?:background|card|muted|popover|sidebar|window-ground|mkt-paper)\)[^()]*\btransparent\b/;
const color = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const say = message => ({ rejected: message });

/** A rule that looks at every part of the file. `wrong` says whether a part breaks it. */
function rule(name, message, wrong) {
  const messages = lint.utils.ruleMessages(name, say(message));
  const check = enabled => (root, result) => {
    if (enabled) root.walk(node => { if (wrong(node)) lint.utils.report({ ruleName: name, result, node, message: messages.rejected }); });
  };
  return lint.createPlugin(name, Object.assign(check, { ruleName: name, messages }));
}

export const designStylelintPlugins = [
  "stylelint-declaration-strict-value",
  rule(GLASS, "Use a --glass or --blur token, so that every see-through surface looks and reads the same.", node =>
    node.type === "decl" && !node.prop.startsWith("--mkt-") && (ownGlass.test(node.value) || /backdrop-filter$/.test(node.prop) && !/^(?:none|var\(--(?:blur(?:-panel)?|mkt-blur-window)\))$/.test(node.value))),
  rule(MARKETING, "The marketing kit is for the website. Use the tokens and components of the apps.", node =>
    node.type === "atrule" && node.name === "import" && /marketing\.css|website\//.test(node.params)
    || node.type === "rule" && /\.mkt\b/.test(node.selector)
    || node.type === "decl" && /--mkt-/.test(node.prop + node.value)),
  rule(COLORS, "A color of the website belongs in a --mkt- token of packages/ui/design/marketing.css.", node =>
    node.type === "decl" && !node.prop.startsWith("--mkt-") && color.test(node.value)),
];

/** No app may use the marketing kit. */
export const appStylelint = files => ({ files, rules: { [MARKETING]: true } });

function measurementRules(properties) {
  return {
    "scale-unlimited/declaration-strict-value": [properties, {
      disableFix: true,
      ignoreFunctions: false,
      ignoreAtRules: { "@font-face": ["font-family", "font-style", "font-weight", "font-display"] },
      ignoreValues: {
        "": structuralValues,
        "font-variant-numeric": [...structuralValues, "tabular-nums"],
      },
    }],
    "declaration-property-value-disallowed-list": {
      [space]: [measurement],
      [typography]: [measurement],
      "/radius$/": [measurement],
      "/^(?:transition|animation)$/": [
        ...rawMotion,
        "/^(?!(?:none|inherit|initial|unset)$)(?!.*var\\(--).+$/",
      ],
      [motion]: rawMotion,
    },
  };
}

/** What only an app has to keep to. */
const freeOfApps = Object.fromEntries([MARKETING, "color-no-hex", "function-disallowed-list", "media-feature-name-value-allowed-list", "declaration-no-important", "selector-max-specificity"].map(name => [name, null]));

/** The website shares the app's rules for type, space, corners, motion, layers and see-through surfaces. */
export const marketingStylelint = files => ({
  files,
  rules: {
    ...freeOfApps, ...measurementRules([...measurements, "z-index"]),
    [GLASS]: true,
    [COLORS]: true, "color-named": "never", "selector-class-pattern": "^(?!ds-)[a-z][a-z0-9]*(?:-[a-z0-9]+)*$", "no-duplicate-selectors": true,
  },
});

/** The demo on the website. It lays its parts over the real pages of the apps by their ids and its own layers, so the rules about selectors and layers leave it alone. */
export const demoStylelint = files => ({ files, rules: { ...freeOfApps, "selector-class-pattern": null, ...measurementRules(measurements), [GLASS]: true, [COLORS]: true, "color-named": "never", "no-duplicate-selectors": true } });

export function designStylelint(files) {
  return {
    files,
    rules: {
      [GLASS]: true,
      ...measurementRules(tokenProperties),
      "color-no-hex": true,
      "color-named": "never",
      "function-disallowed-list": ["/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)$/i"],
      "media-feature-name-value-allowed-list": { "/^(?:min-|max-)?(?:width|device-width)$/": ["720px", "1024px"] },
      "declaration-no-important": true,
      "no-duplicate-selectors": true,
      "selector-max-specificity": "0,3,0",
      "selector-class-pattern": "^(?!ds-)[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
    },
  };
}
