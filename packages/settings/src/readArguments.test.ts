import { describe, expect, it } from "vite-plus/test";

import { readArguments } from "./readArguments";
import { settingNames } from "./settingNames";

const names = [settingNames.databaseHost, settingNames.databaseName];
const read = (args: Record<string, unknown>, rawArgs: ReadonlyArray<string> = []) =>
  readArguments({ args: { _: [], ...args }, names, rawArgs });
// Stands for a password that was typed by mistake.
const SECRET = "postgres://app:hunter2@db.example/app";
const unnamed = "is a value without its name. It is not shown, as it may hold a password";

describe("the arguments of a command", () => {
  it.each<{ args: Record<string, unknown>; setting: string; what: string }>([
    { args: { datasbaseUrl: "x" }, setting: "--datasbaseUrl", what: "an unknown name" },
    { args: { "database-host": "" }, setting: "--database-host", what: "an empty value" },
    { args: { "database-host": false }, setting: "--database-host", what: "a negated name" },
    { args: { "database-host": "--database-name=a" }, setting: "--database-host", what: "a forgotten value" },
    { args: { "env-file": "" }, setting: "--env-file", what: "a file without a name" }
  ])("refuses $what", ({ args, setting }) => {
    expect(read(args)).toMatchObject({ ok: false, problems: [{ setting }] });
  });

  it.each<{ rawArgs: string[]; setting: string; stray: string[]; what: string }>([
    { rawArgs: [SECRET], setting: "argument 1", stray: [SECRET], what: "alone" },
    {
      rawArgs: ["--database-host", "a", SECRET],
      setting: "argument 3",
      stray: [SECRET],
      what: "after the value of a name"
    },
    {
      rawArgs: ["--database-host=a", SECRET],
      setting: "the value after --database-host",
      stray: [SECRET],
      what: "after a name with its value"
    },
    {
      rawArgs: ["--database-name", SECRET, SECRET],
      setting: "argument 3",
      stray: [SECRET],
      what: "also given as a value"
    },
    {
      rawArgs: ["--database-host", "database-host", SECRET],
      setting: "argument 3",
      stray: [SECRET],
      what: "after a value that is spelled like a name"
    },
    { rawArgs: [`--datbase-url`, SECRET], setting: "argument 2", stray: [SECRET], what: "after an unknown name" }
  ])("says where a value without a name stands, $what", ({ rawArgs, setting, stray }) => {
    expect(read({ _: stray }, rawArgs)).toStrictEqual({ ok: false, problems: [{ message: unnamed, setting }] });
  });

  it("gives the position of each value after a --, also of one that looks like a name", () => {
    const stray = ["--database-host", SECRET];

    expect(read({ _: stray }, ["--", ...stray])).toStrictEqual({
      ok: false,
      problems: [
        { message: unnamed, setting: "argument 2" },
        { message: unnamed, setting: "argument 3" }
      ]
    });
  });

  it.each<{ args: Record<string, unknown>; setting: string; what: string }>([
    { args: { "password=hunter2": false }, setting: "--password", what: "a negated name with a value" },
    { args: { h: true, n: true, u: true }, setting: "a single dash", what: "letters after a single dash" }
  ])("repeats no value of $what", ({ args, setting }) => {
    expect(read(args)).toStrictEqual({
      ok: false,
      problems: [{ message: "is not known here. See --help", setting }]
    });
  });

  it("gives the values by setting name", () => {
    expect(read({ "database-host": "a", databaseHost: "a", "env-file": "b" })).toStrictEqual({
      envFile: "b",
      given: { [settingNames.databaseHost]: "a" },
      ok: true
    });
  });
});
