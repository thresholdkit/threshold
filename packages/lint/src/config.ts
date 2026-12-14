import type { OxlintConfig } from "vite-plus/lint";

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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

export type BoundariesPolicy = {
  disallow: { to: { element: { type: string | string[] } } };
  from: { element: { type: string | string[] } };
  message: string;
};

export const createBoundariesRule = ({ policies }: { policies: BoundariesPolicy[] }) =>
  ["error", { default: "allow", policies }] satisfies NonNullable<OxlintConfig["rules"]>[string];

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

const readPackageLicense = ({ packageJsonPath }: { packageJsonPath: string }) => {
  const { license } = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { license?: string };

  if (license !== MIT_LICENSE && license !== AGPL_LICENSE) {
    throw new Error(
      `${packageJsonPath}: license must be "${MIT_LICENSE}" or "${AGPL_LICENSE}", got ${String(license)}`
    );
  }

  return license;
};

/**
 * Element order matters: in `@boundaries/elements` the first matching element wins by default,
 * so `dispatch` must precede the `engine` element that also covers its files. The ordering fixture test proves it.
 * Package elements come from each `packages/<dir>/package.json` license, so a new package is classified on load.
 * The engine's license is read the same way and must be AGPL-3.0-only.
 */
export const createBoundariesElements = ({ packagesDir }: { packagesDir: string }): BoundariesElement[] => {
  const engineLicense = readPackageLicense({ packageJsonPath: join(packagesDir, ENGINE_PACKAGE_DIR, "package.json") });

  if (engineLicense !== AGPL_LICENSE) {
    throw new Error(
      `${packagesDir}/${ENGINE_PACKAGE_DIR}: engine license must be "${AGPL_LICENSE}", got ${engineLicense}`
    );
  }

  const packageDirs = readdirSync(packagesDir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json")) ? [entry.name] : []
    )
    .toSorted();
  const packageElements = packageDirs.flatMap((dir) =>
    dir !== ENGINE_PACKAGE_DIR
      ? [
          {
            mode: ELEMENT_MODE.full,
            pattern: `packages/${dir}/**`,
            type:
              readPackageLicense({ packageJsonPath: join(packagesDir, dir, "package.json") }) === MIT_LICENSE
                ? boundariesElementTypes.mit
                : boundariesElementTypes.agpl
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

// Package specifiers resolve into `dist`, which boundaries cannot map back to an element, so they are banned by name.
export const dispatchSpecifierPatterns = [
  { group: ["@thresholdkit/*/dispatch", "@thresholdkit/*/dispatch/*"], message: "Only the engine imports dispatch" }
];

export const dispatchSpecifierRule = ["error", { patterns: dispatchSpecifierPatterns }] satisfies NonNullable<
  OxlintConfig["rules"]
>[string];

export const thresholdLintRules = {
  "eslint/capitalized-comments": "off",
  "eslint/id-length": "off",
  "eslint/max-statements": "off",
  "eslint/no-continue": "off",
  "eslint/no-magic-numbers": ["warn", { ignore: [-1, 0, 1, 2], ignoreArrayIndexes: true, ignoreDefaultValues: true }],
  "eslint/no-nested-ternary": "error",
  "eslint/no-restricted-imports": dispatchSpecifierRule,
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
          ],
          patterns: dispatchSpecifierPatterns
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
