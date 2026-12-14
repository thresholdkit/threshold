import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  boundariesLintPlugin,
  boundariesLintSettings,
  createBoundariesElements,
  createBoundariesRule,
  engineOverrides,
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintPlugins,
  thresholdLintRules
} from "./config";
import plugin from "./plugin";

const srcDir = dirname(fileURLToPath(import.meta.url));
const RULE_SOURCE_FILE_COUNT = 23;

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
      ...engineOverrides.flatMap(({ rules }) => Object.keys(rules ?? {}))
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
      ...engineOverrides.flatMap(({ rules }) => Object.keys(rules ?? {}))
    ];
    const enabledPrefixes = new Set<string>([...thresholdLintPlugins, thresholdLintPlugin.name]);

    for (const key of configuredRuleKeys) {
      const prefix = key.slice(0, key.indexOf("/"));

      expect(enabledPrefixes.has(prefix), key).toBe(true);
    }
  });

  it("exposes the boundaries plugin and the resolver setting that lets it see TypeScript files", () => {
    expect(boundariesLintPlugin).toBe("eslint-plugin-boundaries");
    expect(boundariesLintSettings).toStrictEqual({ "import/resolver": { node: { extensions: [".ts", ".js"] } } });
  });

  it("builds a boundaries rule that allows by default and applies the given policies", () => {
    const policy = { disallow: { to: { element: { type: "b" } } }, from: { element: { type: "a" } }, message: "no" };

    expect(createBoundariesRule({ policies: [policy] })).toStrictEqual([
      "error",
      { default: "allow", policies: [policy] }
    ]);
  });

  it("enables the engine authoring rules only for the engine package", () => {
    const engineFile = "packages/engine/src/plans/read.ts";
    const otherFile = "packages/lint/src/plugin.ts";
    const engineRules = engineOverrides.filter(({ files }) =>
      files.some((pattern) => matchesGlob(engineFile, pattern))
    );

    expect(engineRules).toHaveLength(1);
    expect(engineOverrides.some(({ files }) => files.some((pattern) => matchesGlob(otherFile, pattern)))).toBe(false);
    expect(engineRules[0]?.rules).toMatchObject({
      "eslint/no-restricted-imports": ["error", expect.any(Object)],
      "threshold/migration-with-schema": "error",
      "threshold/named-table-constraints": "error",
      "threshold/no-select-all": "error",
      "threshold/single-table-data-statements": "error",
      "threshold/uuid-ids": "error"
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

  it("classifies every workspace package by license, with dispatch ahead of engine", () => {
    const packagesDir = join(srcDir, "..", "..");
    const elements = createBoundariesElements({ packagesDir });
    const patterns = elements.map(({ pattern }) => pattern);
    const packageDirs = readdirSync(packagesDir, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json"))
    );

    for (const { name } of packageDirs) {
      expect(patterns, name).toContain(`packages/${name}/**`);
    }
    expect(patterns.indexOf("packages/engine/src/dispatch/**")).toBeLessThan(patterns.indexOf("packages/engine/**"));
    expect(elements.find(({ pattern }) => pattern === "packages/lint/**")?.type).toBe("mit");
    expect(elements.find(({ pattern }) => pattern === "packages/engine/**")?.type).toBe("engine");
  });

  it("rejects a package whose license is not classified", () => {
    const packagesDir = mkdtempSync(join(tmpdir(), "boundaries-packages-"));

    try {
      mkdirSync(join(packagesDir, "engine"));
      writeFileSync(join(packagesDir, "engine", "package.json"), JSON.stringify({ license: "AGPL-3.0-only" }));
      mkdirSync(join(packagesDir, "unlicensed"));
      writeFileSync(join(packagesDir, "unlicensed", "package.json"), JSON.stringify({ license: "Proprietary" }));

      expect(() => createBoundariesElements({ packagesDir })).toThrow("license must be");
    } finally {
      rmSync(packagesDir, { force: true, recursive: true });
    }
  });

  it("rejects an engine whose license is not AGPL-3.0-only", () => {
    const packagesDir = mkdtempSync(join(tmpdir(), "boundaries-engine-"));

    try {
      mkdirSync(join(packagesDir, "engine"));
      writeFileSync(join(packagesDir, "engine", "package.json"), JSON.stringify({ license: "MIT" }));

      expect(() => createBoundariesElements({ packagesDir })).toThrow(
        'engine license must be "AGPL-3.0-only", got MIT'
      );
    } finally {
      rmSync(packagesDir, { force: true, recursive: true });
    }
  });
});
