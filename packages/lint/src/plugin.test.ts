import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { thresholdLintPlugin, thresholdLintRules } from "./config.js";
import plugin from "./plugin.js";

const srcDir = dirname(fileURLToPath(import.meta.url));

const portedRuleNames = [
  "no-deep-relative-imports",
  "no-duplicate-id-literals",
  "no-internal-constants-in-tests",
  "no-literal-union-type",
  "no-reexport",
  "no-repeated-test-setup",
  "no-useless-array-copy",
  "prefer-const-for-literal-types",
  "prefer-destructured-mock-ids",
  "prefer-flat-map",
  "prefer-immutable-array-methods",
  "prefer-satisfies-fixtures",
  "require-module-folder"
];

describe("@thresholdkit/lint plugin", () => {
  it("names the plugin for the public package", () => {
    expect(plugin.meta?.name).toBe("@thresholdkit/lint");
  });

  it("registers every ported rule with meta and create", () => {
    for (const name of portedRuleNames) {
      const rule = plugin.rules[name];

      expect(rule, name).toBeDefined();
      expect(rule?.meta, name).toBeDefined();
      expect(typeof rule?.create, name).toBe("function");
    }
  });

  it("registers exactly the ported rules", () => {
    expect(Object.keys(plugin.rules).toSorted()).toEqual(portedRuleNames.toSorted());
  });

  it("configures only rules the plugin registers", () => {
    const configuredNames = Object.keys(thresholdLintRules).flatMap((key) =>
      key.startsWith("threshold/") ? [key.slice("threshold/".length)] : []
    );

    expect(configuredNames.length).toBeGreaterThan(0);

    for (const name of configuredNames) {
      expect(plugin.rules, name).toHaveProperty([name]);
    }
    expect(thresholdLintPlugin).toEqual({ name: "threshold", specifier: "@thresholdkit/lint" });
  });

  it("imports every rule source file into the plugin", () => {
    const pluginSource = readFileSync(join(srcDir, "plugin.ts"), "utf8");
    const ruleFiles = readdirSync(join(srcDir, "rules")).filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts")
    );

    expect(ruleFiles).toHaveLength(12);

    for (const file of ruleFiles) {
      expect(pluginSource, file).toContain(`./rules/${file.replace(/\.ts$/, ".js")}"`);
    }
  });
});
