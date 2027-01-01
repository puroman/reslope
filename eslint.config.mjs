import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { appEslint, designEslint, desktopEslint, nativeDesignEslint, websiteEslint } from "./scripts/design/eslint-plugin.mjs";
import { tailwindEslint } from "./scripts/design/tailwind-lint.mjs";

export default defineConfig([
  globalIgnores([".data/**", "coverage/**", "playwright-report/**", "public/vendor/**", "cli/**", "apps/**/dist/**", "website/**/dist/**"]),
  reactHooks.configs.flat.recommended,
  designEslint(["packages/ui/design/**/*.{ts,tsx}"], { catalogue: true }),
  designEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/*.{ts,tsx}", "packages/ui/!(design)/**/*.{ts,tsx}"]),
  desktopEslint(["apps/desktop/src/**/*.ts"]),
  appEslint(["apps/**/*.{ts,tsx,js,mjs}", "packages/**/*.{ts,tsx}"]),
  websiteEslint(["website/src/!(kit).{ts,tsx}"]),
  websiteEslint(["website/src/kit.tsx"], { kit: true }),
  tailwindEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/**/*.{ts,tsx}"]),
  { ...nativeDesignEslint(["src/**/*.ts", "apps/api/src/**/*.ts"]), ignores: ["src/lib/template-library/**"] },
  nativeDesignEslint(["apps/mobile/src/**/*.{ts,tsx}"]),
  tailwindEslint(["apps/mobile/src/**/*.{ts,tsx}"], "apps/mobile/src/global.css"),
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: { "@typescript-eslint/no-explicit-any": "warn" },
  },
  {
    // What stands in for React Native in a browser. Its own modules read refs and clocks while they draw.
    files: ["website/app/phone/**/*.{ts,tsx}"],
    rules: { "react-hooks/refs": "off", "react-hooks/purity": "off", "react-hooks/set-state-in-effect": "off", "@typescript-eslint/no-explicit-any": "off" },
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
