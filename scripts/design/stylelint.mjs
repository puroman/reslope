const space = "/^(?:gap|row-gap|column-gap|padding|margin)(?:-|$)/";
const motion = "/^(?:transition|animation)-(?:duration|delay|timing-function)$/";
const typography = "/^(?:font(?:-(?!variant-numeric$)[a-z-]+)?|line-height|letter-spacing)$/";
const tokenProperties = [
  "/color$/", "/^(?:background(?:-image)?|fill|stroke)$/",
  typography, "font-variant-numeric", "/radius$/", "/shadow$/", "z-index", motion, space,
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

export const designStylelintPlugins = ["stylelint-declaration-strict-value"];

export function designStylelint(files, { catalogue = false } = {}) {
  return {
    files,
    rules: {
      "scale-unlimited/declaration-strict-value": [tokenProperties, {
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
      "color-no-hex": true,
      "color-named": "never",
      "function-disallowed-list": ["/^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)$/i"],
      "media-feature-name-value-allowed-list": { "/^(?:min-|max-)?(?:width|device-width)$/": ["720px", "1024px"] },
      "declaration-no-important": true,
      "no-duplicate-selectors": true,
      "selector-max-specificity": "0,3,0",
      "selector-class-pattern": catalogue ? "^ds-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$" : "^(?!ds-)[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
    },
  };
}
