import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  boundariesLintSettings,
  boundariesPolicies,
  createBoundariesElements,
  createBoundariesRule,
  dispatchSpecifierRule
} from "./config";

type Diagnostic = { code: string; filename: string; message: string };

const srcDir = dirname(fileURLToPath(import.meta.url));
const fixtureRoot = join(srcDir, "..", "fixtures", "boundaries");
const BOUNDARIES_CODE = "boundaries(dependencies)";
const RESTRICTED_IMPORT_CODE = "eslint(no-restricted-imports)";
const MIT_AGPL_MESSAGE = "MIT packages must not import AGPL packages";
const DISPATCH_MESSAGE = "Only the engine imports dispatch";

const buildConfig = () => {
  const require = createRequire(import.meta.url);
  const packagesDir = join(fixtureRoot, "packages");

  return {
    categories: { correctness: "off" },
    jsPlugins: [require.resolve("eslint-plugin-boundaries")],
    rules: {
      "boundaries/dependencies": createBoundariesRule({ policies: boundariesPolicies }),
      "eslint/no-restricted-imports": dispatchSpecifierRule
    },
    settings: {
      ...boundariesLintSettings,
      "boundaries/elements": createBoundariesElements({ packagesDir })
    }
  };
};

// oxlint exits 1 when it reports errors; the JSON report is still on stdout.
const runLint = ({ configPath }: { configPath: string }) => {
  try {
    return execFileSync("vp", ["lint", "-c", configPath, "--format", "json", "."], {
      cwd: fixtureRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    });
  } catch (error) {
    return (error as { stdout: string }).stdout;
  }
};

const lintFixtures = () => {
  const configDir = mkdtempSync(join(tmpdir(), "boundaries-fixtures-"));
  const configPath = join(configDir, "oxlintrc.json");

  try {
    writeFileSync(configPath, JSON.stringify(buildConfig()));

    const report: { diagnostics: Diagnostic[] } = JSON.parse(runLint({ configPath }));

    return report.diagnostics;
  } finally {
    rmSync(configDir, { force: true, recursive: true });
  }
};

const diagnostics = lintFixtures();

const messagesFor = ({ file }: { file: string }) =>
  diagnostics.flatMap(({ filename, code, message }) => (filename === file ? [{ code, message }] : []));

describe("boundaries rules on fixture files", () => {
  it("blocks an MIT package importing the engine", () => {
    expect(messagesFor({ file: "packages/domain/src/importsEngine.ts" })).toEqual([
      expect.objectContaining({ code: BOUNDARIES_CODE, message: expect.stringContaining(MIT_AGPL_MESSAGE) })
    ]);
  });

  it("blocks an MIT package importing a license-derived AGPL package", () => {
    expect(messagesFor({ file: "packages/domain/src/importsAgpl.ts" })).toEqual([
      expect.objectContaining({ code: BOUNDARIES_CODE, message: expect.stringContaining(MIT_AGPL_MESSAGE) })
    ]);
  });

  it("classifies dispatch before engine, so MIT hits the dispatch policy and not the AGPL one", () => {
    expect(messagesFor({ file: "packages/domain/src/importsDispatch.ts" })).toEqual([
      expect.objectContaining({ code: BOUNDARIES_CODE, message: expect.stringContaining(DISPATCH_MESSAGE) })
    ]);
  });

  it("blocks apps and non-engine AGPL packages from importing dispatch", () => {
    for (const file of ["apps/api/src/importsDispatch.ts", "packages/pg/src/useDispatch.ts"]) {
      expect(messagesFor({ file }), file).toEqual([
        expect.objectContaining({ code: BOUNDARIES_CODE, message: expect.stringContaining(DISPATCH_MESSAGE) })
      ]);
    }
  });

  it("blocks dispatch imported through a package specifier", () => {
    expect(messagesFor({ file: "packages/domain/src/importsDispatchSpecifier.ts" })).toEqual([
      expect.objectContaining({ code: RESTRICTED_IMPORT_CODE })
    ]);
  });

  it("allows the engine to import dispatch and apps to import the engine", () => {
    expect(messagesFor({ file: "packages/engine/src/run.ts" })).toEqual([]);
    expect(messagesFor({ file: "apps/api/src/importsEngine.ts" })).toEqual([]);
    expect(messagesFor({ file: "packages/domain/src/clean.ts" })).toEqual([]);
  });
});
