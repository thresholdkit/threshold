import {
  boundariesLintPlugin,
  boundariesLintSettings,
  createBoundariesElements,
  createBoundariesPolicies,
  createBoundariesRule,
  engineOverrides,
  postgresOverrides,
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintPlugins,
  thresholdLintRules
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
    jsPlugins: [thresholdLintPlugin, boundariesLintPlugin],
    options: {
      typeAware: true,
      typeCheck: true
    },
    overrides: [...thresholdLintOverrides, ...engineOverrides, ...postgresOverrides],
    plugins: thresholdLintPlugins,
    rules: {
      ...thresholdLintRules,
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
      "db:down": {
        cache: false,
        command:
          "vp exec -c '(podman compose down -v --remove-orphans >/dev/null 2>&1 || true); podman rm -f threshold-postgres-1 threshold_postgres_1 >/dev/null 2>&1 || true'"
      },
      "db:up": { cache: false, command: "podman compose up -d --wait" },
      knip: { cache: false, command: "vp exec knip" },
      "test:all": {
        cache: false,
        command: ["vp test", "vp run test:integration:local"]
      },
      "test:integration:local": {
        cache: false,
        command: "vp exec -c 'vp run db:up && vp run test:integration; status=$?; vp run db:down; exit $status'"
      }
    }
  },
  staged: {
    "*": "vp check --fix"
  },
  test: {
    projects: [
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
