import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { appEslint, designEslint, desktopEslint, phoneEslint, sharedEslint, websiteEslint } from "./scripts/design/eslint-plugin.mjs";
import { tailwindEslint } from "./scripts/design/tailwind-lint.mjs";
import { ownLook } from "./scripts/design/exceptions.mjs";

export default defineConfig([
  globalIgnores([".data/**", "coverage/**", "playwright-report/**", "public/vendor/**", "apps/mobile/{android,ios}/**", "apps/**/dist/**", "website/**/dist/**", "website/dist.site/**"]),
  reactHooks.configs.flat.recommended,
  // Everywhere, so that a new folder is under these rules from its first file.
  sharedEslint(["**/*.{ts,tsx,mts,js,mjs,cjs}"], Object.keys(ownLook)),
  designEslint(["packages/ui/design/**/*.{ts,tsx}"], { catalogue: true }),
  designEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/*.{ts,tsx}", "packages/ui/!(design)/**/*.{ts,tsx}"]),
  desktopEslint(["apps/desktop/src/**/*.ts"]),
  appEslint(["apps/**/*.{ts,tsx,js,mjs}", "packages/**/*.{ts,tsx}"]),
  websiteEslint(["website/src/!(kit).{ts,tsx}"]),
  websiteEslint(["website/src/kit.tsx"], { kit: true }),
  tailwindEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/**/*.{ts,tsx}"]),
  phoneEslint(["apps/mobile/src/!(theme).ts", "apps/mobile/src/*.tsx", "apps/mobile/src/*/**/*.{ts,tsx}"]),
  tailwindEslint(["apps/mobile/src/**/*.{ts,tsx}"], "apps/mobile/src/global.css"),
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: { "@typescript-eslint/no-explicit-any": "warn" },
  },
  {
    // What stands in for React Native and the system's own controls in a browser. The systems give those their sizes, and the code of it reads refs and clocks while it draws.
    files: ["website/app/phone/**/*.{ts,tsx}"],
    rules: { "design-system/no-raw-size": "off", "react-hooks/refs": "off", "react-hooks/purity": "off", "react-hooks/set-state-in-effect": "off", "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    // The first files of somebody's own site, and the bar on a shared page. They stand in other people's pages, without the styles of the app.
    files: ["packages/sites/src/starter.ts", "packages/sites/src/shares.ts"],
    rules: { "design-system/no-raw-size": "off", "design-system/no-raw-color": "off" },
  },
  {
    files: ["apps/api/src/**/*.ts", "src/lib/application/**/*.ts", "src/lib/authz.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
]);
