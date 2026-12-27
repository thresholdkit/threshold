import { describe, expect, it } from "vite-plus/test";

import { readArguments } from "./readArguments";
import { settingNames } from "./settingNames";

const names = [settingNames.databaseHost, settingNames.databaseName];
const read = (args: Record<string, unknown>) => readArguments({ args: { _: [], ...args }, names });

describe("the arguments of a command", () => {
  it.each<{ args: Record<string, unknown>; setting: string; what: string }>([
    { args: { datasbaseUrl: "x" }, setting: "--datasbaseUrl", what: "an unknown name" },
    { args: { _: ["staging"] }, setting: "staging", what: "a value without a name" },
    { args: { "database-host": "" }, setting: "--database-host", what: "an empty value" },
    { args: { "database-host": false }, setting: "--database-host", what: "a negated name" },
    { args: { "database-host": "--database-name=a" }, setting: "--database-host", what: "a forgotten value" },
    { args: { "env-file": "" }, setting: "--env-file", what: "a file without a name" }
  ])("refuses $what", ({ args, setting }) => {
    expect(read(args)).toMatchObject({ ok: false, problems: [{ setting }] });
  });

  it("gives the values by setting name", () => {
    expect(read({ "database-host": "a", databaseHost: "a", "env-file": "b" })).toStrictEqual({
      envFile: "b",
      given: { [settingNames.databaseHost]: "a" },
      ok: true
    });
  });
});
