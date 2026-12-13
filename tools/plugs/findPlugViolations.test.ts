import { describe, expect, it } from "vite-plus/test";

import { type PlugEntry, type PlugFile, findPlugViolations } from "./findPlugViolations.ts";

const plugFile = {
  firstLine: "// PLUG P1: fakes the outlet. Replaced in M2.",
  path: "packages/engine/src/outlet.plug.ts"
} as const satisfies PlugFile;
const plugEntry = {
  fakes: "the outlet",
  file: "packages/engine/src/outlet.plug.ts",
  id: "P1",
  replacedIn: "M2"
} as const satisfies PlugEntry;
const noRelease = null;
const codesOf = (violations: ReturnType<typeof findPlugViolations>): string[] =>
  violations.map((violation) => violation.code);

describe("findPlugViolations", () => {
  it("reports unlisted_plug for a plug file absent from the inventory", () => {
    const violations = findPlugViolations({ files: [plugFile], inventory: [], releaseTag: noRelease });

    expect(violations).toEqual([{ code: "unlisted_plug", path: plugFile.path }]);
  });

  it("reports missing_plug_file for an inventory entry with no file", () => {
    const violations = findPlugViolations({ files: [], inventory: [plugEntry], releaseTag: noRelease });

    expect(violations).toEqual([{ code: "missing_plug_file", path: plugEntry.file }]);
  });

  it("reports bad_plug_header for a first line that does not match", () => {
    const violations = findPlugViolations({
      files: [{ ...plugFile, firstLine: "// PLUG P1: fakes the outlet." }],
      inventory: [plugEntry],
      releaseTag: noRelease
    });

    expect(codesOf(violations)).toEqual(["bad_plug_header"]);
  });

  it("accepts the SQL header prefix for .plug.sql files", () => {
    const sqlPath = "packages/engine/src/migrations/outlet.plug.sql";
    const violations = findPlugViolations({
      files: [{ firstLine: "-- PLUG P2: fakes the table. Replaced in M3.", path: sqlPath }],
      inventory: [{ ...plugEntry, file: sqlPath, id: "P2", replacedIn: "M3" }],
      releaseTag: noRelease
    });

    expect(violations).toEqual([]);
  });

  it("rejects the TypeScript header prefix in a .plug.sql file", () => {
    const sqlPath = "packages/engine/src/migrations/outlet.plug.sql";
    const violations = findPlugViolations({
      files: [{ firstLine: "// PLUG P2: fakes the table. Replaced in M3.", path: sqlPath }],
      inventory: [{ ...plugEntry, file: sqlPath, id: "P2", replacedIn: "M3" }],
      releaseTag: noRelease
    });

    expect(codesOf(violations)).toEqual(["bad_plug_header"]);
  });

  it("reports plugs_on_release_tag for a release tag while plugs exist", () => {
    const violations = findPlugViolations({
      files: [plugFile],
      inventory: [plugEntry],
      releaseTag: "v0.1.0"
    });

    expect(codesOf(violations)).toEqual(["plugs_on_release_tag"]);
  });

  it("allows a prerelease tag while plugs exist", () => {
    const violations = findPlugViolations({
      files: [plugFile],
      inventory: [plugEntry],
      releaseTag: "v0.1.0-dev.1"
    });

    expect(violations).toEqual([]);
  });

  it("reports nothing for an empty inventory with no files", () => {
    expect(findPlugViolations({ files: [], inventory: [], releaseTag: noRelease })).toEqual([]);
  });

  it("reports nothing for a release tag when the inventory is empty", () => {
    expect(findPlugViolations({ files: [], inventory: [], releaseTag: "v0.1.0" })).toEqual([]);
  });
});
