import js from "@eslint/js";
import prettierConfig from "eslint-config-prettier";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import importPlugin from "eslint-plugin-import-x";
import globals from "globals";
import tseslint from "typescript-eslint";

const MAX_FUNCTION_LINES = 40;
const MAX_COMPLEXITY = 10;
const MAX_NESTING_DEPTH = 3;

export default tseslint.config(
  {
    ignores: [
      "dist",
      "node_modules",
      "coverage",
      "docs/.vitepress/cache",
      "docs/.vitepress/dist",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.{ts,js,mjs}"],
    plugins: { "import-x": importPlugin },
    settings: {
      "import-x/resolver-next": [createTypeScriptImportResolver()],
      // Otherwise the order depends on whether the package has been built.
      "import-x/internal-regex": "^quicktix(/|$)",
    },
    rules: {
      "import-x/no-default-export": "error",
      "import-x/order": [
        "error",
        {
          groups: [
            ["builtin", "external"],
            ["internal", "parent", "sibling", "index"],
          ],
          "newlines-between": "always",
        },
      ],
      "no-empty": ["error", { allowEmptyCatch: false }],
      complexity: ["error", MAX_COMPLEXITY],
      "max-depth": ["error", MAX_NESTING_DEPTH],
      "max-lines-per-function": [
        "warn",
        { max: MAX_FUNCTION_LINES, skipBlankLines: true, skipComments: true },
      ],
    },
  },
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { ignoreRestSiblings: true },
      ],
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true },
      ],
    },
  },
  {
    files: ["src/**/*.ts"],
    ignores: ["src/shared/quickTixConstants.ts"],
    rules: {
      "@typescript-eslint/no-magic-numbers": [
        "error",
        { ignore: [-1, 0, 1], ignoreTypeIndexes: true, ignoreEnums: true },
      ],
    },
  },
  {
    files: ["tests/**/*.ts"],
    rules: {
      "max-lines-per-function": "off",
      // Tests compare patched browser methods by reference.
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    files: ["*.config.{ts,js}", "docs/.vitepress/config.ts"],
    extends: [tseslint.configs.recommended],
    rules: { "import-x/no-default-export": "off" },
  },
  {
    files: ["{examples,scripts}/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  prettierConfig,
);
