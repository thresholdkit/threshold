import type { OxlintConfig } from "vite-plus/lint";

export const thresholdLintPlugin = { name: "threshold", specifier: "@thresholdkit/lint" };

export const thresholdLintRules = {
  "eslint/capitalized-comments": "off",
  "eslint/no-ternary": "off",
  "eslint/one-var": ["error", "never"],
  "eslint/sort-imports": "off",
  "threshold/no-deep-relative-imports": "error",
  "threshold/no-duplicate-id-literals": "error",
  "threshold/no-internal-constants-in-tests": "error",
  "threshold/no-literal-union-type": "error",
  "threshold/no-reexport": "error",
  "threshold/no-repeated-test-setup": "warn",
  "threshold/no-useless-array-copy": "error",
  "threshold/prefer-const-for-literal-types": "error",
  "threshold/prefer-destructured-mock-ids": "error",
  "threshold/prefer-flat-map": "error",
  "threshold/prefer-immutable-array-methods": "error",
  "threshold/prefer-satisfies-fixtures": "warn",
  "threshold/require-module-folder": "warn",
  "typescript/consistent-type-definitions": ["error", "type"],
  "unicorn/filename-case": ["error", { cases: { camelCase: true } }],
  "unicorn/no-null": "off"
} satisfies OxlintConfig["rules"];
