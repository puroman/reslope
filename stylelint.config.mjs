import { appStylelint, designStylelint, designStylelintPlugins, marketingStylelint } from "./scripts/design/stylelint.mjs";

export default {
  plugins: designStylelintPlugins,
  rules: {},
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "packages/ui/design/{tokens,tokens.min,native,window}.css"],
  overrides: [
    designStylelint(["apps/{web,desktop}/src/**/*.css", "packages/ui/**/!(marketing).css"]),
    appStylelint(["{apps,packages}/**/!(marketing).css"]),
    marketingStylelint(["packages/ui/design/marketing.css", "website/src/*.css"]),
  ],
};
