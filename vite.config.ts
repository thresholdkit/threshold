import {
  boundariesLintPlugin,
  boundariesLintSettings,
  createBoundariesElements,
  createBoundariesPolicies,
  createBoundariesRule,
  engineOverrides,
  postgresOverrides,
  storageOverrides,
  lintOverrides,
  lintPlugin,
  lintPlugins,
  lintRules
} from "@thresholdkit/lint/config";
import { join } from "node:path";
import { defineConfig } from "vite-plus";

const packagesDir = join(import.meta.dirname, "packages");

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
    ignorePatterns: ["dist/**", "node_modules/**", "**/fixtures/**"],
    jsPlugins: [lintPlugin, boundariesLintPlugin],
    options: {
      typeAware: true,
      typeCheck: true
    },
    overrides: [...lintOverrides, ...engineOverrides, ...postgresOverrides, ...storageOverrides],
    plugins: lintPlugins,
    rules: {
      ...lintRules,
      "boundaries/dependencies": createBoundariesRule({ policies: createBoundariesPolicies({ packagesDir }) })
    },
    settings: {
      ...boundariesLintSettings,
      "boundaries/elements": createBoundariesElements({ packagesDir })
    }
  },
  run: {
    tasks: {
      "check:all": {
        cache: false,
        command: ["vp check", "vp test", "vp exec knip"]
      },
      "gen:db": {
        cache: false,
        command: [
          "vp run -r build",
          "vpx tools/codegen/generateDbTypes.ts",
          "vp check --fix packages/engine/src/database/engineDb.ts packages/gateway/src/database/gatewayDb.ts"
        ]
      },
      knip: { cache: false, command: "vp exec knip" },
      setup: { cache: false, command: ["vp run -r build", "vpx apps/backend/src/setup.ts"] },
      start: { cache: false, command: ["vp run -r build", "vpx apps/backend/src/main.ts"] },
      "test:all": {
        cache: false,
        command: ["vp test", "vp run test:integration"]
      }
    }
  },
  staged: {
    "*": "vp check --fix"
  },
  test: {
    projects: [
      "apps/*/vite.config.ts",
      "packages/*/vite.config.ts",
      {
        test: {
          exclude: ["**/node_modules/**", "**/dist/**", "**/*.integration.test.ts"],
          include: ["tools/**/*.test.ts"],
          name: "root"
        }
      }
    ]
  }
});
