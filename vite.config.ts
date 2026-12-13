import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    bracketSpacing: true,
    printWidth: 120,
    semi: true,
    singleQuote: false,
    sortImports: {
      groups: [
        "type-import",
        ["value-builtin", "value-external"],
        "type-internal",
        "value-internal",
        ["type-parent", "type-sibling", "type-index"],
        ["value-parent", "value-sibling", "value-index"],
        "unknown"
      ]
    },
    trailingComma: "none"
  },
  lint: {
    categories: {
      correctness: "error",
      nursery: "error",
      style: "warn"
    },
    env: {
      builtin: true,
      es6: true,
      node: true
    },
    ignorePatterns: ["dist/**", "node_modules/**"],
    rules: {
      "eslint/no-ternary": "off",
      "eslint/one-var": ["error", "never"],
      "eslint/sort-imports": "off",
      "typescript/consistent-type-definitions": ["error", "type"],
      "unicorn/filename-case": ["error", { cases: { camelCase: true } }],
      "unicorn/no-null": "off"
    }
  },
  staged: {
    "*": "vp check --fix"
  }
});
