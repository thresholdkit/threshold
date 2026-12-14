import {
  boundariesLintPlugin,
  boundariesLintSettings,
  createBoundariesRule,
  engineOverrides,
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintPlugins,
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
    jsPlugins: [thresholdLintPlugin, boundariesLintPlugin],
    options: {
      typeAware: true,
      typeCheck: true
    },
    overrides: [...thresholdLintOverrides, ...engineOverrides],
    plugins: thresholdLintPlugins,
    rules: {
      ...thresholdLintRules,
      "boundaries/dependencies": createBoundariesRule({
        policies: [
          {
            disallow: { to: { element: { type: "engine" } } },
            from: { element: { type: "mit" } },
            message: "MIT packages must not import AGPL packages"
          },
          {
            disallow: { to: { element: { type: "dispatch" } } },
            from: { element: { type: ["mit", "app"] } },
            message: "Only the engine imports dispatch"
          }
        ]
      })
    },
    settings: {
      ...boundariesLintSettings,
      "boundaries/elements": [
        { mode: "full", pattern: "packages/engine/src/dispatch/**", type: "dispatch" },
        { mode: "full", pattern: "packages/engine/**", type: "engine" },
        {
          mode: "full",
          pattern: "packages/{domain,lint,migration-protocol,shared-utilities,tsconfig}/**",
          type: "mit"
        },
        { mode: "full", pattern: "apps/**", type: "app" }
      ]
    }
  },
  staged: {
    "*": "vp check --fix"
  }
});
