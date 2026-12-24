import { designStylelint, designStylelintPlugins } from "./scripts/design/stylelint.mjs";

export default {
  plugins: designStylelintPlugins,
  rules: {},
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "packages/ui/design/{tokens,tokens.min,native}.css"],
  overrides: [
    designStylelint(["apps/web/src/**/*.css", "packages/ui/**/*.css"]),
  ],
};
