// Where a command takes its settings from, and that a refusal repeats no value.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { readSettings } from "./readSettings";
import { settingNames } from "./settingNames";

const SECRET = "not-to-be-printed";
const names = [
  settingNames.databaseUrl,
  settingNames.databaseHost,
  settingNames.databaseName,
  settingNames.databasePassword
];
const env = { DB_HOST: "db.example.com", EMPTY: "", OWN_URL: `postgres://app:${SECRET}@localhost/db` };

const read = (...args: string[]) => readSettings({ args, defaultFile: "/no/such/file", env, names });

const itWithFile = it.extend<{ file: string }>({
  // oxlint-disable-next-line no-empty-pattern
  file: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "settings-"));
    const file = join(directory, "own.env");
    await writeFile(file, `DATABASE_HOST=of-the-file\nDATABASE_NAME=of-the-file\nOWN_HOST=named-in-the-file\n`);
    await use(file);
    await rm(directory, { force: true, recursive: true });
  }
});

describe("where a setting comes from", () => {
  itWithFile("the arguments come first, then the named file, then the environment", async ({ file }) => {
    const result = await readSettings({
      args: [`--env-file=${file}`, "--database-host=of-the-argument"],
      defaultFile: "/no/such/file",
      env,
      names
    });

    expect(result).toMatchObject({
      isFileNamed: true,
      ok: true,
      sourceNames: ["the arguments", "own.env", "the environment"],
      sources: [{ DATABASE_HOST: "of-the-argument" }, { DATABASE_HOST: "of-the-file" }, env]
    });
  });

  itWithFile("the environment comes before the default file", async ({ file }) => {
    expect(await readSettings({ args: [], defaultFile: file, env, names })).toMatchObject({
      sourceNames: ["the arguments", "the environment", "own.env"],
      sources: [{}, env, { DATABASE_HOST: "of-the-file" }]
    });
  });

  itWithFile.for([
    { args: (file: string) => ["--env-file", file], expected: "named-in-the-file", what: "of the named file" },
    { args: () => [], expected: "of-the-environment", what: "of the environment over the default file" }
  ])("{env:NAME} takes the variable $what", async ({ args, expected }, { file }) => {
    const result = await readSettings({
      args: [...args(file), "--database-host={env:OWN_HOST}"],
      defaultFile: file,
      env: { OWN_HOST: "of-the-environment" },
      names
    });

    expect(result).toMatchObject({ sources: [{ DATABASE_HOST: expected }, expect.anything(), expect.anything()] });
  });

  itWithFile("{env:NAME} finds a variable of the file", async ({ file }) => {
    expect(await read("--env-file", file, "--database-host={env:OWN_HOST}")).toMatchObject({
      sources: [{ DATABASE_HOST: "named-in-the-file" }, {}, {}]
    });
  });

  itWithFile("a named file takes the place of the default one", async ({ file }) => {
    const other = `${file}.other`;
    await writeFile(other, "DATABASE_PASSWORD=of-the-other-file\n");
    const result = await readSettings({ args: ["--env-file", other], defaultFile: file, env: {}, names });

    expect(result).toMatchObject({ ok: true, sources: [{}, { DATABASE_PASSWORD: "of-the-other-file" }, {}] });
    expect(result).not.toHaveProperty(["sources", 1, "DATABASE_HOST"]);
  });

  it("a named file that is not there is refused, and the default one may be missing", async () => {
    expect(await read("--env-file=/no/such/other")).toMatchObject({ ok: false, problems: [{ setting: "--env-file" }] });
    expect(await read()).toMatchObject({ ok: true });
  });
});

describe("arguments of a command", () => {
  it.each([
    { args: ["--database-host", "localhost"], expected: { DATABASE_HOST: "localhost" }, what: "a value after a space" },
    { args: ["--database-host=localhost"], expected: { DATABASE_HOST: "localhost" }, what: "a value after =" },
    { args: ["--", "--database-host=a"], expected: { DATABASE_HOST: "a" }, what: "arguments after a --" },
    { args: ["--database-host={env:DB_HOST}"], expected: { DATABASE_HOST: "db.example.com" }, what: "a variable" },
    {
      args: ["--database-url={env:OWN_URL}"],
      expected: { DATABASE_URL: `postgres://app:${SECRET}@localhost/db` },
      what: "a URL with its password from a variable"
    }
  ])("takes $what", async ({ args, expected }) => {
    expect(await read(...args)).toMatchObject({ ok: true, sources: [expected, {}, {}] });
  });

  it.each([
    { args: ["--datasbase-url", SECRET], named: "--datasbase-url: not known here", what: "an unknown argument" },
    { args: [`--postgres://app:${SECRET}@h`], named: "arguments: not known here", what: "a value written as a name" },
    { args: [SECRET], named: "arguments: hold a value without its name", what: "a value alone" },
    { args: ["--database-host"], named: "--database-host: needs a value", what: "a value that is missing" },
    {
      args: ["--database-url", "--database-host=a"],
      named: "--database-url: needs a value",
      what: "a forgotten value"
    },
    { args: ["--database-host={env:NONE}"], named: "reads NONE, which is not set", what: "a variable that is not set" },
    { args: ["--database-host={env:EMPTY}"], named: "reads EMPTY, which is not set", what: "an empty variable" },
    { args: ["--database-host=a{env:DB_HOST}"], named: "only as its whole value", what: "a variable inside a value" },
    { args: [`--database-host={env:${SECRET} x}`], named: "NAME is letters", what: "a name that is none" },
    { args: [`-p${SECRET}`], named: "arguments: not known here", what: "a value behind one dash" },
    { args: ["--database-host=a", "--database-host=b"], named: "is given more than once", what: "a repeated argument" },
    { args: [`--database-password=${SECRET}`], named: "must not hold a password", what: "a password as it is" },
    { args: [`--database-url=postgres://a:${SECRET}@h/d`], named: "must not hold a password", what: "one in a URL" }
  ])("refuses $what, and repeats no value", async ({ args, named }) => {
    const result = await read(...args);
    const text = result.ok ? "" : result.problems.map(({ message, setting }) => `${setting}: ${message}`).join("\n");

    expect(text).toContain(named);
    expect(text).not.toContain(SECRET);
  });
});
