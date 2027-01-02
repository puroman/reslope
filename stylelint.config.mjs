import { ownStyles } from "./scripts/design/exceptions.mjs";
import { appStylelint, demoStylelint, designStylelint, designStylelintPlugins, marketingStylelint } from "./scripts/design/stylelint.mjs";

export default {
  plugins: designStylelintPlugins,
  rules: {},
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "website/dist.site/**", "public/vendor/**", "apps/mobile/{android,ios}/**", ...Object.keys(ownStyles)],
  overrides: [
    // Every stylesheet, so that a new folder is under the rules from its first file.
    designStylelint(["**/*.css"]),
    appStylelint(["**/*.css"]),
    // The website has the same measurements and its own kit.
    marketingStylelint(["packages/ui/design/marketing.css", "website/{src,blog}/**/*.css"]),
    demoStylelint(["website/app/**/*.css"]),
    // The parts of the catalogue for a page that the server draws alone. They carry its names.
    { files: ["src/lib/standalone-page.css"], rules: { "selector-class-pattern": null } },
  ],
};
