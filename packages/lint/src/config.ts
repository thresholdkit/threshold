import type { OxlintConfig } from "vite-plus/lint";

type Overrides = NonNullable<OxlintConfig["overrides"]>;
export type OxlintOverride = Overrides[number];

export const thresholdLintPlugin = { name: "threshold", specifier: "@thresholdkit/lint" };

// Oxlint built-in plugins the shared rules require.
export const thresholdLintPlugins: NonNullable<OxlintConfig["plugins"]> = [
  "eslint",
  "typescript",
  "unicorn",
  "oxc",
  "import"
];

export const boundariesLintPlugin = "eslint-plugin-boundaries";

// Without an extension list the resolver leaves `.ts` imports unresolved and nothing is checked.
export const boundariesLintSettings = {
  "import/resolver": { node: { extensions: [".ts", ".js"] } }
} satisfies OxlintConfig["settings"];

export const createBoundariesRule = ({ policies }: { policies: Record<string, unknown>[] }) =>
  ["error", { default: "allow", policies }] satisfies NonNullable<OxlintConfig["rules"]>[string];

export const thresholdLintRules = {
  "eslint/capitalized-comments": "off",
  "eslint/id-length": "off",
  "eslint/max-statements": "off",
  "eslint/no-continue": "off",
  "eslint/no-magic-numbers": ["warn", { ignore: [-1, 0, 1, 2], ignoreArrayIndexes: true, ignoreDefaultValues: true }],
  "eslint/no-nested-ternary": "error",
  "eslint/no-ternary": "off",
  "eslint/no-void": "error",
  "eslint/one-var": ["error", "never"],
  "eslint/sort-imports": "off",
  "import/consistent-type-specifier-style": "off",
  "import/exports-last": "off",
  "import/extensions": ["error", "never", { ignorePackages: true }],
  "import/group-exports": "off",
  "import/no-named-export": "off",
  "import/no-nodejs-modules": "off",
  "import/prefer-default-export": "off",
  "threshold/no-deep-relative-imports": "error",
  "threshold/no-duplicate-id-literals": "error",
  "threshold/no-internal-constants-in-tests": "error",
  "threshold/no-literal-union-type": "error",
  "threshold/no-match-subject-in-handler": "error",
  "threshold/no-raw-kysely-sql": "error",
  "threshold/no-reexport": "error",
  "threshold/no-repeated-test-setup": "warn",
  "threshold/no-useless-array-copy": "error",
  "threshold/prefer-const-for-literal-types": "error",
  "threshold/prefer-destructured-mock-ids": "error",
  "threshold/prefer-flat-map": "error",
  "threshold/prefer-immutable-array-methods": "error",
  // Enabled with the console packages.
  "threshold/prefer-match-over-compound-ifs": "off",
  "threshold/prefer-match-return-type": "error",
  "threshold/prefer-p-select": "error",
  "threshold/prefer-record-over-match": "error",
  "threshold/prefer-satisfies-fixtures": "warn",
  // The console apps enable this with their own src path; the rule matches any `src/` path.
  "threshold/require-module-folder": "off",
  "typescript/consistent-type-definitions": ["error", "type"],
  "unicorn/filename-case": ["error", { cases: { camelCase: true } }],
  "unicorn/no-null": "off"
} satisfies OxlintConfig["rules"];

export const engineOverrides: OxlintOverride[] = [
  {
    files: ["packages/engine/**"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              message: "The engine must not import the postgres package; the edge runs postgres to engine only.",
              name: "@thresholdkit/postgres"
            }
          ]
        }
      ],
      "threshold/migration-with-schema": "error",
      "threshold/named-table-constraints": "error",
      "threshold/no-select-all": "error",
      "threshold/single-table-data-statements": "error",
      "threshold/uuid-ids": "error"
    }
  }
];

export const thresholdLintOverrides: Overrides = [
  {
    files: [
      "**/*.test.{ts,tsx}",
      "**/*.testUtils.ts",
      "**/*.typetest.ts",
      "**/*.misuse.ts",
      "packages/engine/src/migrations/**/*.ts"
    ],
    rules: {
      "threshold/no-literal-union-type": "off",
      "threshold/prefer-const-for-literal-types": "off"
    }
  }
];
