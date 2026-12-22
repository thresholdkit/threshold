import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  engineOverrides,
  postgresOverrides,
  storageOverrides,
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintPlugins,
  thresholdLintRules
} from "./config";
import plugin from "./plugin";

const srcDir = dirname(fileURLToPath(import.meta.url));
const RULE_SOURCE_FILE_COUNT = 24;

const registeredRuleNames = [
  "migration-with-schema",
  "named-table-constraints",
  "no-deep-relative-imports",
  "no-duplicate-id-literals",
  "no-internal-constants-in-tests",
  "no-literal-union-type",
  "no-match-subject-in-handler",
  "no-raw-kysely-sql",
  "no-reexport",
  "no-repeated-test-setup",
  "no-select-all",
  "no-useless-array-copy",
  "prefer-const-for-literal-types",
  "prefer-destructured-mock-ids",
  "prefer-flat-map",
  "prefer-immutable-array-methods",
  "prefer-is-matching",
  "prefer-match-over-compound-ifs",
  "prefer-match-return-type",
  "prefer-p-select",
  "prefer-record-over-match",
  "prefer-satisfies-fixtures",
  "require-module-folder",
  "single-table-data-statements",
  "uuid-ids"
];

describe("@thresholdkit/lint plugin", () => {
  it("names the plugin for the public package", () => {
    expect(plugin.meta?.name).toBe("@thresholdkit/lint");
  });

  it("registers every rule with meta and create", () => {
    for (const name of registeredRuleNames) {
      const rule = plugin.rules[name];

      expect(rule, name).toBeDefined();
      expect(rule?.meta, name).toBeDefined();
      expect(typeof rule?.create, name).toBe("function");
    }
  });

  it("registers exactly the expected rules", () => {
    expect(Object.keys(plugin.rules).toSorted()).toEqual(registeredRuleNames.toSorted());
  });

  it("configures only rules the plugin registers", () => {
    const configuredKeys = [
      ...Object.keys(thresholdLintRules),
      ...engineOverrides.flatMap(({ rules }) => Object.keys(rules ?? {})),
      ...postgresOverrides.flatMap(({ rules }) => Object.keys(rules ?? {})),
      ...storageOverrides.flatMap(({ rules }) => Object.keys(rules ?? {}))
    ];
    const configuredNames = configuredKeys.flatMap((key) =>
      key.startsWith("threshold/") ? [key.slice("threshold/".length)] : []
    );

    expect(configuredNames.length).toBeGreaterThan(0);

    for (const name of configuredNames) {
      expect(plugin.rules, name).toHaveProperty([name]);
    }
    expect(thresholdLintPlugin).toEqual({ name: "threshold", specifier: "@thresholdkit/lint" });
  });

  it("lists the oxlint plugins the shared rules need", () => {
    expect(thresholdLintPlugins).toStrictEqual(["eslint", "typescript", "unicorn", "oxc", "import"]);
  });

  it("enables a plugin for every configured rule prefix", () => {
    const configuredRuleKeys = [
      ...Object.keys(thresholdLintRules),
      ...thresholdLintOverrides.flatMap(({ rules }) => Object.keys(rules ?? {})),
      ...engineOverrides.flatMap(({ rules }) => Object.keys(rules ?? {})),
      ...postgresOverrides.flatMap(({ rules }) => Object.keys(rules ?? {})),
      ...storageOverrides.flatMap(({ rules }) => Object.keys(rules ?? {}))
    ];
    const enabledPrefixes = new Set<string>([...thresholdLintPlugins, thresholdLintPlugin.name]);

    for (const key of configuredRuleKeys) {
      const prefix = key.slice(0, key.indexOf("/"));

      expect(enabledPrefixes.has(prefix), key).toBe(true);
    }
  });

  it("enables the storage authoring rules only for the engine and the gateway packages", () => {
    const enabledFor = (file: string) =>
      storageOverrides.filter(({ files }) => files.some((pattern) => matchesGlob(file, pattern)));

    expect(enabledFor("packages/engine/src/plans/read.ts")).toHaveLength(1);
    expect(enabledFor("packages/gateway/src/access/bindingReader.ts")).toHaveLength(1);
    expect(enabledFor("packages/lint/src/plugin.ts")).toStrictEqual([]);
    expect(storageOverrides.map(({ rules }) => rules)).toStrictEqual([
      {
        "threshold/migration-with-schema": "error",
        "threshold/named-table-constraints": "error",
        "threshold/no-select-all": "error",
        "threshold/single-table-data-statements": "error",
        "threshold/uuid-ids": "error"
      }
    ]);
  });

  it("allows file names with a timestamp for the migrations of both packages", () => {
    const allowedFor = (file: string) =>
      thresholdLintOverrides.filter(
        ({ files, rules }) =>
          rules?.["unicorn/filename-case"] === "off" && files.some((pattern) => matchesGlob(file, pattern))
      );

    expect(allowedFor("packages/engine/src/migrations/1_a-b.ts")).toHaveLength(1);
    expect(allowedFor("packages/gateway/src/migrations/1_a-b.ts")).toHaveLength(1);
    expect(allowedFor("packages/postgres/src/migrations/1_a-b.ts")).toStrictEqual([]);
  });

  it("allows file names with a timestamp for migrations under src/database/migrations", () => {
    const allowedFor = (file: string) =>
      thresholdLintOverrides.filter(
        ({ files, rules }) =>
          rules?.["unicorn/filename-case"] === "off" && files.some((pattern) => matchesGlob(file, pattern))
      );

    expect(allowedFor("packages/engine/src/database/migrations/1_a-b.ts")).toHaveLength(1);
    expect(allowedFor("packages/gateway/src/database/migrations/1_a-b.ts")).toHaveLength(1);
    expect(allowedFor("packages/postgres/src/database/migrations/1_a-b.ts")).toStrictEqual([]);
  });

  it("bans the gateway import for the engine and the postgres package only", () => {
    const gatewayBan = { message: expect.any(String), name: "@thresholdkit/gateway" };
    const postgresFile = "packages/postgres/src/prepareStorage.ts";
    const gatewayFile = "packages/gateway/src/tenancy/defineTenancy.ts";
    const postgresRules = postgresOverrides.filter(({ files }) =>
      files.some((pattern) => matchesGlob(postgresFile, pattern))
    );

    expect(postgresRules).toHaveLength(1);
    expect(postgresOverrides.some(({ files }) => files.some((pattern) => matchesGlob(gatewayFile, pattern)))).toBe(
      false
    );
    expect(postgresRules[0]?.rules).toMatchObject({
      "eslint/no-restricted-imports": ["error", { paths: [gatewayBan] }]
    });
    expect(engineOverrides[0]?.rules).toMatchObject({
      "eslint/no-restricted-imports": ["error", { paths: expect.arrayContaining([gatewayBan]) }]
    });
  });

  it("turns the literal-type rules off for test files", () => {
    const testFile = "packages/lint/src/rules/example.test.ts";
    const testOverrides = thresholdLintOverrides.filter(({ files }) =>
      files.some((pattern) => matchesGlob(testFile, pattern))
    );

    expect(testOverrides).not.toHaveLength(0);

    for (const { rules } of testOverrides) {
      expect(rules).toMatchObject({
        "threshold/no-literal-union-type": "off",
        "threshold/prefer-const-for-literal-types": "off"
      });
    }
  });

  it("imports every rule source file into the plugin", () => {
    const pluginSource = readFileSync(join(srcDir, "plugin.ts"), "utf8");
    const ruleFiles = readdirSync(join(srcDir, "rules")).filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts")
    );

    expect(ruleFiles).toHaveLength(RULE_SOURCE_FILE_COUNT);

    for (const file of ruleFiles) {
      expect(pluginSource, file).toContain(`./rules/${file.replace(/\.ts$/, "")}"`);
    }
  });
});
