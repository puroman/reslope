import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { designEslint, nativeDesignEslint } from "./scripts/design/eslint-plugin.mjs";
import { tailwindEslint } from "./scripts/design/tailwind-lint.mjs";

export default defineConfig([
  globalIgnores([".data/**", "coverage/**", "playwright-report/**", "public/vendor/**", "cli/**", "apps/**/dist/**"]),
  reactHooks.configs.flat.recommended,
  designEslint(["packages/ui/design/**/*.{ts,tsx}"], { catalogue: true }),
  designEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/*.{ts,tsx}", "packages/ui/!(design)/**/*.{ts,tsx}"]),
  tailwindEslint(["apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/**/*.{ts,tsx}"]),
  nativeDesignEslint(["apps/mobile/src/**/*.{ts,tsx}"]),
  tailwindEslint(["apps/mobile/src/**/*.tsx"], "apps/mobile/src/global.css"),
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: { "@typescript-eslint/no-explicit-any": "warn" },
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
