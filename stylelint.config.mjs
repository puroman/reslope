import { designStylelint, designStylelintPlugins } from "./scripts/design/stylelint.mjs";

export default {
  plugins: designStylelintPlugins,
  rules: {},
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "packages/ui/design/tokens{,.min}.css"],
  overrides: [
    designStylelint(["packages/ui/design/**/*.css"], { catalogue: true }),
    designStylelint(["apps/web/src/**/*.css", "packages/ui/{*,!(design)/**/*}.css"]),
  ],
};
