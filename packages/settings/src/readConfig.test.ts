import { describe, expect, it } from "vite-plus/test";

import { type Environment, readConfig } from "./readConfig";

const URL_PASSWORD = "url-secret";
const runtimeUrl = "postgres://app@db.internal:6432/threshold";
const unreadable = "is not a PostgreSQL URL: postgres://user@host:port/database";
const noHost = "needs a host name or an IP address";
const noUser = "needs a user that is percent-encoded correctly";
const noDatabase = "needs a database that is percent-encoded correctly";
const unknownParameter = "has an unsupported parameter, only sslmode is allowed";
const urlWithPassword = `postgres://app:${URL_PASSWORD}@db.internal/threshold`;
const minimal = { DATABASE_PASSWORD: "app-secret", DATABASE_URL: runtimeUrl } satisfies Environment;

const read = (env: Environment) => {
  const result = readConfig(env);

  if (!result.ok) {
    throw new Error(`refused: ${JSON.stringify(result.problems)}`);
  }

  return result.config;
};

const problemsOf = (env: Environment) => {
  const result = readConfig(env);

  return result.ok ? [] : result.problems;
};

const settingsOf = (env: Environment) => problemsOf(env).map(({ setting }) => setting);

describe("readConfig", () => {
  it("serves both connections from the runtime URL and its password when there is no maintenance URL", () => {
    const config = read(minimal);

    expect(config.database).toEqual({
      connection: { database: "threshold", host: "db.internal", port: 6432, ssl: false, user: "app" },
      password: { from: "environment", setting: "DATABASE_PASSWORD", value: "app-secret" }
    });
    expect(config.maintenance).toEqual(config.database);
    expect(config).toMatchObject({ poolSize: 10, port: 3000 });
  });

  it("gives the maintenance connection its own login and password file", () => {
    const { maintenance } = read({
      ...minimal,
      DATABASE_MAINTENANCE_PASSWORD_FILE: "/run/secrets/owner",
      DATABASE_MAINTENANCE_URL: "postgresql://owner@db.internal/threshold"
    });

    expect(maintenance).toEqual({
      connection: { database: "threshold", host: "db.internal", port: 5432, ssl: false, user: "owner" },
      password: { from: "file", path: "/run/secrets/owner", setting: "DATABASE_MAINTENANCE_PASSWORD_FILE" }
    });
  });

  it("decodes a percent-encoded user, password and database, and reads an IPv6 address", () => {
    const { database } = read({ DATABASE_URL: "postgres://app%40eu:p%40ss%2Fw%3Ard@[::1]/thresh%20old" });

    expect(database).toEqual({
      connection: { database: "thresh old", host: "::1", port: 5432, ssl: false, user: "app@eu" },
      password: { from: "environment", setting: "DATABASE_URL", value: "p@ss/w:rd" }
    });
  });

  it.each([
    { mode: "disable", ssl: false },
    { mode: "no-verify", ssl: { rejectUnauthorized: false } },
    { mode: "require", ssl: { rejectUnauthorized: true } },
    { mode: "verify-full", ssl: { rejectUnauthorized: true } }
  ])("reads sslmode=$mode", ({ mode, ssl }) => {
    expect(read({ ...minimal, DATABASE_URL: `${runtimeUrl}?sslmode=${mode}` }).database.connection.ssl).toEqual(ssl);
  });

  it.each(["allow", "prefer", "verify-ca", "VERIFY-FULL", ""])(
    "refuses sslmode=%s instead of connecting with less than it asks",
    (mode) => {
      expect(problemsOf({ ...minimal, DATABASE_URL: `${runtimeUrl}?sslmode=${mode}` })).toEqual([
        {
          message: "has an unsupported sslmode: use one of disable, no-verify, require, verify-full, once",
          setting: "DATABASE_URL"
        }
      ]);
    }
  );

  it("refuses unknown parameters with one message, however many there are", () => {
    const url = `${runtimeUrl}?sslrootcert=/ca&host=other`;

    expect(problemsOf({ ...minimal, DATABASE_URL: url })).toEqual([
      { message: unknownParameter, setting: "DATABASE_URL" }
    ]);
  });

  it("refuses a repeated sslmode", () => {
    const url = `${runtimeUrl}?sslmode=disable&sslmode=verify-full`;

    expect(problemsOf({ ...minimal, DATABASE_URL: url })).toEqual([
      {
        message: "has an unsupported sslmode: use one of disable, no-verify, require, verify-full, once",
        setting: "DATABASE_URL"
      }
    ]);
  });

  it("prints no part of a password that ends up in the name of a parameter", () => {
    const url = "postgres://app:123?s3cret%40db.internal/threshold";
    const problems = problemsOf({ DATABASE_PASSWORD: "app-secret", DATABASE_URL: url });

    expect(problems).toContainEqual({ message: unknownParameter, setting: "DATABASE_URL" });
    expect(JSON.stringify(problems)).not.toMatch(/123|s3cret|db\.internal/);
  });

  // The password setting is there, so that each URL is refused for its own fault and not for the lack of a password.
  it.each([
    { messages: ["is required"], name: "no URL", url: undefined },
    { messages: ["is required"], name: "an empty URL", url: "" },
    { messages: [unreadable], name: "text that is no URL", url: "db.internal/threshold" },
    { messages: [unreadable], name: "another protocol", url: "mysql://app@db.internal/threshold" },
    { messages: [unreadable], name: "a port that is not a number", url: "postgres://app@db.internal:x/threshold" },
    { messages: ["has port 0"], name: "port 0", url: "postgres://app@db.internal:0/threshold" },
    // A URL without a host cannot name a user.
    { messages: [noHost, noUser], name: "no host", url: "postgres:///threshold" },
    { messages: [noHost], name: "a socket directory as host", url: "postgres://app@%2Fvar%2Frun/threshold" },
    { messages: [noUser], name: "no user", url: "postgres://db.internal/threshold" },
    { messages: [noDatabase], name: "no database", url: "postgres://app@db.internal" },
    { messages: [noUser], name: "a user that is badly encoded", url: "postgres://a%zz@db.internal/threshold" }
  ])("refuses $name", ({ messages, url }) => {
    expect(problemsOf({ DATABASE_PASSWORD: "app-secret", DATABASE_URL: url })).toEqual(
      messages.map((message) => ({ message, setting: "DATABASE_URL" }))
    );
  });

  it("refuses a password that is badly encoded", () => {
    expect(problemsOf({ DATABASE_URL: "postgres://app:%zz@db.internal/threshold" })).toEqual([
      { message: "has a password that is not percent-encoded correctly", setting: "DATABASE_URL" }
    ]);
  });

  it.each(["?", "#", "/"])("prints no part of a password that holds an unencoded %s", (character) => {
    const url = `postgres://app:123${character}hidden=rest@db.internal/threshold`;

    expect(problemsOf({ DATABASE_PASSWORD: "app-secret", DATABASE_URL: url })).toEqual([
      { message: unreadable, setting: "DATABASE_URL" }
    ]);
  });

  it.each([
    { env: { DATABASE_PASSWORD: "s", DATABASE_URL: urlWithPassword }, name: "in the URL and the setting" },
    { env: { DATABASE_PASSWORD_FILE: "/f", DATABASE_URL: urlWithPassword }, name: "in the URL and the file" },
    { env: { ...minimal, DATABASE_PASSWORD_FILE: "/f" }, name: "in the setting and the file" },
    { env: { DATABASE_URL: runtimeUrl }, name: "nowhere" }
  ])("refuses a password that is $name", ({ env }) => {
    expect(problemsOf(env)).toEqual([
      {
        message: "set the password in exactly one of DATABASE_URL, DATABASE_PASSWORD, DATABASE_PASSWORD_FILE",
        setting: "DATABASE_URL"
      }
    ]);
  });

  it("asks each URL for a password, the maintenance URL not taking the runtime one", () => {
    const env = { DATABASE_MAINTENANCE_URL: "postgres://owner@db.internal/threshold", DATABASE_URL: runtimeUrl };

    expect(settingsOf({ ...env, DATABASE_PASSWORD: "" })).toEqual(["DATABASE_URL", "DATABASE_MAINTENANCE_URL"]);
  });

  it.each(["DATABASE_MAINTENANCE_PASSWORD", "DATABASE_MAINTENANCE_PASSWORD_FILE"])(
    "asks for the maintenance URL that %s belongs to",
    (name) => {
      expect(problemsOf({ ...minimal, [name]: "s" })).toEqual([
        { message: "is required", setting: "DATABASE_MAINTENANCE_URL" }
      ]);
    }
  );

  it.each([
    { expected: 7, poolSize: "7" },
    { expected: 50, poolSize: "50" },
    { expected: 10, poolSize: "" }
  ])("takes a pool size of '$poolSize'", ({ expected, poolSize }) => {
    expect(read({ ...minimal, DATABASE_POOL_SIZE: poolSize }).poolSize).toBe(expected);
  });

  it.each(["6", "0", "-7", "7.5", "ten"])("refuses a pool size of %s", (poolSize) => {
    expect(problemsOf({ ...minimal, DATABASE_POOL_SIZE: poolSize })).toEqual([
      { message: "must be a whole number of at least 7", setting: "DATABASE_POOL_SIZE" }
    ]);
  });

  it.each(["1", "65535"])("listens on port %s", (port) => {
    expect(read({ ...minimal, PORT: port }).port).toBe(Number(port));
  });

  it.each(["0", "65536", "http"])("refuses port %s", (port) => {
    expect(settingsOf({ ...minimal, PORT: port })).toEqual(["PORT"]);
  });

  it("reports every problem at once and repeats no value", () => {
    const problems = problemsOf({
      DATABASE_MAINTENANCE_URL: `postgres://owner:${URL_PASSWORD}@db.internal`,
      DATABASE_PASSWORD: "app-secret",
      DATABASE_POOL_SIZE: "99-secret",
      DATABASE_URL: `${urlWithPassword}?sslmode=secret-mode`,
      PORT: "secret-port"
    });

    expect(problems.map(({ setting }) => setting).toSorted()).toEqual([
      "DATABASE_MAINTENANCE_URL",
      "DATABASE_POOL_SIZE",
      "DATABASE_URL",
      "DATABASE_URL",
      "PORT"
    ]);
    expect(JSON.stringify(problems)).not.toMatch(
      /url-secret|app-secret|secret-mode|secret-port|99-secret|db\.internal/
    );
  });
});
