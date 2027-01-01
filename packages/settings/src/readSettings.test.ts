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

const read = ({ envFile, given }: { envFile?: string; given?: Parameters<typeof readSettings>[0]["given"] } = {}) =>
  readSettings({ defaultFile: "/no/such/file", env, envFile, given, names });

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
    const result = await read({ envFile: file, given: { DATABASE_HOST: "of-the-argument" } });

    expect(result).toMatchObject({
      isFileNamed: true,
      ok: true,
      sourceNames: ["the arguments", "own.env", "the environment"],
      sources: [{ DATABASE_HOST: "of-the-argument" }, { DATABASE_HOST: "of-the-file" }, env]
    });
  });

  itWithFile("the environment comes before the default file", async ({ file }) => {
    expect(await readSettings({ defaultFile: file, env, names })).toMatchObject({
      sourceNames: ["the arguments", "the environment", "own.env"],
      sources: [{}, env, { DATABASE_HOST: "of-the-file" }]
    });
  });

  itWithFile.for([
    { envFile: (file: string) => file, expected: "named-in-the-file", what: "of the named file" },
    { envFile: () => undefined, expected: "of-the-environment", what: "of the environment over the default file" }
  ])("{env:NAME} takes the variable $what", async ({ envFile, expected }, { file }) => {
    const result = await readSettings({
      defaultFile: file,
      env: { OWN_HOST: "of-the-environment" },
      envFile: envFile(file),
      given: { DATABASE_HOST: "{env:OWN_HOST}" },
      names
    });

    expect(result).toMatchObject({ sources: [{ DATABASE_HOST: expected }, expect.anything(), expect.anything()] });
  });

  itWithFile("{env:NAME} finds a variable of the file", async ({ file }) => {
    expect(await read({ envFile: file, given: { DATABASE_HOST: "{env:OWN_HOST}" } })).toMatchObject({
      sources: [{ DATABASE_HOST: "named-in-the-file" }, {}, {}]
    });
  });

  itWithFile("a named file takes the place of the default one", async ({ file }) => {
    const other = `${file}.other`;
    await writeFile(other, "DATABASE_PASSWORD=of-the-other-file\n");
    const result = await readSettings({ defaultFile: file, env: {}, envFile: other, names });

    expect(result).toMatchObject({ ok: true, sources: [{}, { DATABASE_PASSWORD: "of-the-other-file" }, {}] });
    expect(result).not.toHaveProperty(["sources", 1, "DATABASE_HOST"]);
  });

  it("a named file that is not there is refused, and the default one may be missing", async () => {
    expect(await read({ envFile: "/no/such/other" })).toMatchObject({
      ok: false,
      problems: [{ setting: "--env-file" }]
    });
    expect(await read()).toMatchObject({ ok: true });
  });
});

describe("values given as arguments", () => {
  it.each([
    { expected: "localhost", name: settingNames.databaseHost, value: "localhost", what: "a value as it is" },
    { expected: "db.example.com", name: settingNames.databaseHost, value: "{env:DB_HOST}", what: "a variable" },
    {
      expected: `postgres://app:${SECRET}@localhost/db`,
      name: settingNames.databaseUrl,
      value: "{env:OWN_URL}",
      what: "a URL with its password from a variable"
    }
  ])("takes $what", async ({ expected, name, value }) => {
    expect(await read({ given: { [name]: value } })).toMatchObject({
      ok: true,
      sources: [{ [name]: expected }, {}, {}]
    });
  });

  it.each([
    {
      given: { DATABASE_HOST: "{env:NONE}" },
      named: "reads NONE, which is not set",
      what: "a variable that is not set"
    },
    { given: { DATABASE_HOST: "{env:EMPTY}" }, named: "reads EMPTY, which is not set", what: "an empty variable" },
    { given: { DATABASE_HOST: "a{env:DB_HOST}" }, named: "only as its whole value", what: "a variable inside a value" },
    { given: { DATABASE_HOST: `{env:${SECRET} x}` }, named: "NAME is letters", what: "a name that is none" },
    { given: { DATABASE_PASSWORD: SECRET }, named: "--database-password: must not hold", what: "a password as it is" },
    { given: { DATABASE_URL: `postgres://a:${SECRET}@h/d` }, named: "must not hold a password", what: "one in a URL" }
  ])("refuses $what, and repeats no value", async ({ given, named }) => {
    const result = await read({ given });
    const text = result.ok ? "" : result.problems.map(({ message, setting }) => `${setting}: ${message}`).join("\n");

    expect(text).toContain(named);
    expect(text).not.toContain(SECRET);
  });
});

describe("the hash of a seed key as an argument", () => {
  it("is refused when it is typed, and not repeated", async () => {
    const result = await readSettings({
      defaultFile: "/no/such/file",
      env,
      given: { [settingNames.seedKeyHash]: SECRET },
      names: [settingNames.seedKeyHash]
    });

    expect(result).toStrictEqual({
      ok: false,
      problems: [
        {
          message: "must not hold the hash of a key, which others could read. Use {env:NAME} or a hash file",
          setting: "--seed-key-hash"
        }
      ]
    });
  });
});
