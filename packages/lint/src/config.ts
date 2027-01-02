import type { OxlintConfig } from "vite-plus/lint";

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Overrides = NonNullable<OxlintConfig["overrides"]>;
export type OxlintOverride = Overrides[number];

export const lintPlugin = { name: "threshold", specifier: "@thresholdkit/lint" };

// Oxlint built-in plugins the shared rules require.
export const lintPlugins: NonNullable<OxlintConfig["plugins"]> = ["eslint", "typescript", "unicorn", "oxc", "import"];

export const boundariesLintPlugin = "eslint-plugin-boundaries";

const WORKSPACE_SCOPE = "@thresholdkit";

// Without an extension list the resolver leaves `.ts` imports unresolved and nothing is checked.
// Workspace specifiers resolve into `dist`, which maps to no element, so they are flagged external
// and judged by package name (see `createBoundariesPolicies`).
export const boundariesLintSettings = {
  "boundaries/flag-as-external": { customSourcePatterns: [`${WORKSPACE_SCOPE}/*`] },
  "import/resolver": { node: { extensions: [".ts", ".js"] } }
} satisfies OxlintConfig["settings"];

export type BoundariesPolicy = {
  disallow: {
    to: { element: { type: string | string[] } } | { module: { origin: string; source: string | string[] } };
  };
  from: { element: { type: string | string[] } };
  message: string;
};

export const createBoundariesRule = ({ policies }: { policies: BoundariesPolicy[] }) =>
  ["error", { checkAllOrigins: true, default: "allow", policies }] satisfies NonNullable<OxlintConfig["rules"]>[string];

export const boundariesElementTypes = {
  agpl: "agpl",
  app: "app",
  dispatch: "dispatch",
  engine: "engine",
  mit: "mit"
} as const;

const MIT_LICENSE = "MIT";
const AGPL_LICENSE = "AGPL-3.0-only";
const ENGINE_PACKAGE_DIR = "engine";

const ELEMENT_MODE = { full: "full" } as const;

type BoundariesElement = { mode: typeof ELEMENT_MODE.full; pattern: string; type: string };

type WorkspacePackage = { dir: string; license: typeof MIT_LICENSE | typeof AGPL_LICENSE; name: string };

const readWorkspacePackage = ({ dir, packagesDir }: { dir: string; packagesDir: string }): WorkspacePackage => {
  const packageJsonPath = join(packagesDir, dir, "package.json");
  const { license, name } = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { license?: string; name?: string };

  if (license !== MIT_LICENSE && license !== AGPL_LICENSE) {
    throw new Error(
      `${packageJsonPath}: license must be "${MIT_LICENSE}" or "${AGPL_LICENSE}", got ${String(license)}`
    );
  }

  return { dir, license, name: name ?? dir };
};

const readWorkspacePackages = ({ packagesDir }: { packagesDir: string }): WorkspacePackage[] =>
  readdirSync(packagesDir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json")) ? [entry.name] : []
    )
    .toSorted()
    .map((dir) => readWorkspacePackage({ dir, packagesDir }));

/**
 * Element order matters: in `@boundaries/elements` the first matching element wins by default,
 * so `dispatch` must precede the `engine` element that also covers its files.
 * Package elements come from each `packages/<dir>/package.json` license, so a new package is classified on load.
 * The engine's license is read the same way and must be AGPL-3.0-only.
 */
export const createBoundariesElements = ({ packagesDir }: { packagesDir: string }): BoundariesElement[] => {
  const packages = readWorkspacePackages({ packagesDir });
  const engineLicense = packages.find(({ dir }) => dir === ENGINE_PACKAGE_DIR)?.license;

  if (engineLicense !== AGPL_LICENSE) {
    throw new Error(
      `${packagesDir}/${ENGINE_PACKAGE_DIR}: engine license must be "${AGPL_LICENSE}", got ${String(engineLicense)}`
    );
  }

  const packageElements = packages.flatMap(({ dir, license }) =>
    dir !== ENGINE_PACKAGE_DIR
      ? [
          {
            mode: ELEMENT_MODE.full,
            pattern: `packages/${dir}/**`,
            type: license === MIT_LICENSE ? boundariesElementTypes.mit : boundariesElementTypes.agpl
          }
        ]
      : []
  );

  return [
    {
      mode: ELEMENT_MODE.full,
      pattern: `packages/${ENGINE_PACKAGE_DIR}/src/dispatch/**`,
      type: boundariesElementTypes.dispatch
    },
    { mode: ELEMENT_MODE.full, pattern: `packages/${ENGINE_PACKAGE_DIR}/**`, type: boundariesElementTypes.engine },
    ...packageElements,
    { mode: ELEMENT_MODE.full, pattern: "apps/**", type: boundariesElementTypes.app }
  ];
};

export const boundariesPolicies: BoundariesPolicy[] = [
  {
    disallow: { to: { element: { type: [boundariesElementTypes.engine, boundariesElementTypes.agpl] } } },
    from: { element: { type: boundariesElementTypes.mit } },
    message: "MIT packages must not import AGPL packages"
  },
  {
    disallow: { to: { element: { type: boundariesElementTypes.dispatch } } },
    from: {
      element: {
        type: [boundariesElementTypes.mit, boundariesElementTypes.app, boundariesElementTypes.agpl]
      }
    },
    message: "Only the engine imports dispatch"
  }
];

// The relative-path policies above cannot see `@thresholdkit/<name>` specifiers; this one bans them by package name.
export const createBoundariesPolicies = ({ packagesDir }: { packagesDir: string }): BoundariesPolicy[] => [
  ...boundariesPolicies,
  {
    disallow: {
      to: {
        module: {
          origin: "external",
          source: readWorkspacePackages({ packagesDir }).flatMap(({ license, name }) =>
            license === AGPL_LICENSE ? [name] : []
          )
        }
      }
    },
    from: { element: { type: boundariesElementTypes.mit } },
    message: "MIT packages must not import AGPL packages"
  }
];

export const lintRules = {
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
  "threshold/camel-case-selects": "error",
  "threshold/no-deep-relative-imports": "error",
  "threshold/no-duplicate-id-literals": "error",
  "threshold/no-internal-constants-in-tests": "error",
  "threshold/no-literal-union-type": "error",
  "threshold/no-match-subject-in-handler": "error",
  "threshold/no-raw-kysely-sql": "error",
  "threshold/no-reexport": "error",
  "threshold/no-repeated-test-setup": "warn",
  "threshold/no-schema-literals": "error",
  "threshold/no-useless-array-copy": "error",
  "threshold/prefer-const-for-literal-types": "error",
  "threshold/prefer-destructured-mock-ids": "error",
  "threshold/prefer-flat-map": "error",
  "threshold/prefer-immutable-array-methods": "error",
  "threshold/prefer-is-matching": "error",
  "threshold/prefer-match-over-compound-ifs": "error",
  "threshold/prefer-match-over-switch": "error",
  "threshold/prefer-match-return-type": "error",
  "threshold/prefer-nullable": "error",
  "threshold/prefer-p-select": "error",
  "threshold/prefer-readonly-utility": "error",
  "threshold/prefer-record-over-match": "error",
  "threshold/prefer-satisfies-fixtures": "warn",
  // The console apps enable this with their own src path; the rule matches any `src/` path.
  "threshold/require-module-folder": "off",
  "typescript/array-type": ["error", { default: "array", readonly: "generic" }],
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
            },
            {
              message: "The engine must not import the gateway package; the edge runs gateway to engine only.",
              name: "@thresholdkit/gateway"
            }
          ]
        }
      ]
    }
  }
];

// The packages that own migrations and query their own schema.
export const storageOverrides: OxlintOverride[] = [
  {
    files: ["packages/engine/**", "packages/gateway/**"],
    rules: {
      "threshold/migration-with-schema": "error",
      "threshold/named-table-constraints": "error",
      "threshold/no-select-all": "error",
      "threshold/single-table-data-statements": "error",
      "threshold/uuid-ids": "error"
    }
  }
];

export const postgresOverrides: OxlintOverride[] = [
  {
    files: ["packages/postgres/**"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              message:
                "The postgres package must not import the gateway package; the edge runs gateway to postgres only.",
              name: "@thresholdkit/gateway"
            }
          ]
        }
      ]
    }
  }
];

export const lintOverrides: Overrides = [
  {
    files: [
      "**/*.test.{ts,tsx}",
      "**/*.testUtils.ts",
      "**/*.benchmark.ts",
      "**/*.typetest.ts",
      "**/*.misuse.ts",
      "packages/{engine,gateway}/src/database/migrations/**/*.ts"
    ],
    rules: {
      "threshold/no-literal-union-type": "off",
      "threshold/prefer-const-for-literal-types": "off"
    }
  },
  {
    files: ["packages/{engine,gateway}/src/database/migrations/**/*.ts"],
    rules: { "unicorn/filename-case": "off" }
  },
  // Written by kysely-codegen (tools/codegen/generateDbTypes.ts), so `ColumnType<...> | null` is not hand-written.
  {
    files: ["packages/engine/src/database/engineDb.ts", "packages/gateway/src/database/gatewayDb.ts"],
    rules: { "threshold/prefer-nullable": "off" }
  }
];
