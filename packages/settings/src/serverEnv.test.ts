import { createEnv } from "@t3-oss/env-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { serverEnv } from "./serverEnv";
import { settingNames } from "./settingNames";

const SECRET = "not-to-be-printed";
const URL_WITHOUT_PASSWORD = "postgres://app@localhost/db";

// A record of its own, since `createEnv` removes the empty variables from what it is given.
const check = (variables: Record<string, string>) => createEnv({ ...serverEnv, runtimeEnv: { ...variables } });

const lines: string[] = [];

beforeEach(() => {
  lines.length = 0;
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    lines.push(line);
  });
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("serverEnv", () => {
  it.each<{ named: string; variables: Record<string, string>; what: string }>([
    { named: settingNames.databaseUrl, variables: {}, what: "nothing" },
    {
      named: settingNames.databaseName,
      variables: { [settingNames.databaseHost]: "localhost" },
      what: "a host without a database"
    },
    {
      named: settingNames.databaseUrl,
      variables: { [settingNames.databaseUrl]: URL_WITHOUT_PASSWORD },
      what: "no password"
    },
    {
      named: settingNames.databaseUrl,
      variables: { [settingNames.databaseUrl]: `mysql://app:${SECRET}@localhost/db` },
      what: "a wrong URL"
    },
    {
      named: settingNames.port,
      variables: { [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost/db`, [settingNames.port]: SECRET },
      what: "a wrong port"
    },
    {
      named: settingNames.databaseUrl,
      variables: { [settingNames.databasePassword]: SECRET, [settingNames.databaseUrl]: "" },
      what: "an empty URL"
    },
    {
      named: settingNames.databaseUrl,
      variables: {
        [settingNames.databasePassword]: SECRET,
        [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost/db`
      },
      what: "two passwords"
    },
    {
      named: settingNames.databaseHost,
      variables: {
        [settingNames.databaseHost]: "other",
        [settingNames.databasePassword]: SECRET,
        [settingNames.databaseUrl]: URL_WITHOUT_PASSWORD
      },
      what: "two hosts"
    }
  ])("ends the process and names the variable for $what", ({ named, variables }) => {
    expect(() => check(variables)).toThrow("exit 1");
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^${named}: `, "u")));
    expect(lines.join("\n")).not.toContain(SECRET);
  });

  it.each<{ variables: Record<string, string>; what: string }>([
    {
      variables: { [settingNames.databaseUrl]: URL_WITHOUT_PASSWORD, [settingNames.databasePassword]: SECRET },
      what: "a URL"
    },
    {
      variables: {
        [settingNames.databaseHost]: "localhost",
        [settingNames.databaseName]: "db",
        [settingNames.databasePassword]: SECRET,
        [settingNames.databaseUser]: "app",
        [settingNames.port]: ""
      },
      what: "parts, with an empty port"
    }
  ])("gives the connection and the defaults for $what", ({ variables }) => {
    const env = check(variables);

    expect(env).toMatchObject({
      database: { connection: { database: "db", host: "localhost", port: 5432, user: "app" } },
      poolSize: 10,
      port: 3000
    });
    expect(env).not.toHaveProperty(settingNames.databasePassword);
  });

  it.each([
    { apiDocs: "", expected: true },
    { apiDocs: "false", expected: false }
  ])("serves the API documentation: $expected for API_DOCS '$apiDocs'", ({ apiDocs, expected }) => {
    const env = check({
      [settingNames.apiDocs]: apiDocs,
      [settingNames.databasePassword]: SECRET,
      [settingNames.databaseUrl]: URL_WITHOUT_PASSWORD
    });

    expect(env.apiDocs).toBe(expected);
  });
});
