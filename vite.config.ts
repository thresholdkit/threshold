import {
  engineOverrides,
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintRules
} from "@thresholdkit/lint/config";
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
    jsPlugins: [thresholdLintPlugin],
    options: {
      typeAware: true,
      typeCheck: true
    },
    overrides: [...thresholdLintOverrides, ...engineOverrides],
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import"],
    rules: thresholdLintRules
  },
  staged: {
    "*": "vp check --fix"
  }
});
