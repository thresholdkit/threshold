import { inspect } from "node:util";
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
  const result = readConfig([env]);

  if (!result.ok) {
    throw new Error(`refused: ${JSON.stringify(result.problems)}`);
  }

  return result.config;
};

const problemsOf = (env: Environment) => {
  const result = readConfig([env]);

  return result.ok ? [] : result.problems;
};

const settingsOf = (env: Environment) => problemsOf(env).map(({ setting }) => setting);

describe("readConfig", () => {
  it("serves both connections from the runtime URL and its password when there is no maintenance URL", () => {
    const config = read(minimal);

    expect(config.database).toEqual({
      connection: { database: "threshold", host: "db.internal", port: 6432, ssl: false, user: "app" },
      password: {
        read: expect.any(Function),
        setting: "DATABASE_PASSWORD",
        storage: { isStatic: true, name: "value" }
      }
    });
    expect(config.maintenance).toEqual(config.database);
    expect(config).toMatchObject({ poolSize: 10, port: 3000 });
  });

  it.each([
    { apiDocs: undefined, expected: true },
    { apiDocs: "", expected: true },
    { apiDocs: "true", expected: true },
    { apiDocs: "false", expected: false }
  ])("serves the API documentation: $expected for API_DOCS '$apiDocs'", ({ apiDocs, expected }) => {
    expect(read({ ...minimal, API_DOCS: apiDocs }).apiDocs).toBe(expected);
  });

  it("refuses an API_DOCS that is neither true nor false", () => {
    expect(problemsOf({ ...minimal, API_DOCS: "maybe" })).toEqual([
      { message: "must be true or false", setting: "API_DOCS" }
    ]);
  });

  it("gives the maintenance connection its own login and password file", async () => {
    const { maintenance } = read({
      ...minimal,
      DATABASE_MAINTENANCE_PASSWORD_FILE: "/run/secrets/owner",
      DATABASE_MAINTENANCE_URL: "postgresql://owner@db.internal/threshold"
    });

    expect(maintenance).toEqual({
      connection: { database: "threshold", host: "db.internal", port: 5432, ssl: false, user: "owner" },
      password: {
        read: expect.any(Function),
        setting: "DATABASE_MAINTENANCE_PASSWORD_FILE",
        storage: { isStatic: false, name: "file" }
      }
    });
    expect(await maintenance.password.read()).toMatchObject({
      message: expect.stringContaining("/run/secrets/owner"),
      ok: false
    });
  });

  it("decodes a percent-encoded user, password and database, and reads an IPv6 address", () => {
    const { database } = read({ DATABASE_URL: "postgres://app%40eu:p%40ss%2Fw%3Ard@[::1]/thresh%20old" });

    expect(database).toEqual({
      connection: { database: "thresh old", host: "::1", port: 5432, ssl: false, user: "app@eu" },
      password: {
        read: expect.any(Function),
        setting: "DATABASE_URL",
        storage: { isStatic: true, name: "value" }
      }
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
    "asks for the maintenance login that %s belongs to",
    (name) => {
      expect(problemsOf({ ...minimal, [name]: "s" })).toEqual([
        { message: "is required", setting: "DATABASE_MAINTENANCE_USER" }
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
      "PORT"
    ]);
    expect(JSON.stringify(problems)).not.toMatch(
      /url-secret|app-secret|secret-mode|secret-port|99-secret|db\.internal/
    );
  });
});

// What the sources come to: a connection written as `login:secret@host:port/database sslmode`. No file of these
// tests exists, so a secret in a file is written as the path that could not be read.
const written = async (sources: ReadonlyArray<Environment>) => {
  const result = readConfig(sources);

  if (!result.ok) {
    return result.problems.map(({ message, setting }) => `${setting}: ${message}`);
  }

  const { database, maintenance } = result.config;

  return Promise.all(
    [database, maintenance].map(async ({ connection: { database: name, host, port, ssl, user }, password }) => {
      const read = await password.read();
      const secret = read.ok ? read.value : read.message.replace(/^ENOENT.* open '(?<path>.*)'$/, "file $<path>");

      return `${user}:${secret}@${host}:${port}/${name}${ssl === false ? "" : " encrypted"}`;
    })
  );
};

const same = (connection: string) => [connection, connection];

describe("a connection in parts", () => {
  const parts = { DATABASE_HOST: "db", DATABASE_NAME: "app", DATABASE_PASSWORD: "p@s/s", DATABASE_USER: "srv" };

  it("connects as a URL would, with nothing percent-encoded", async () => {
    expect(await written([{ ...parts, DATABASE_PORT: "6432", DATABASE_SSLMODE: "require" }])).toStrictEqual(
      same("srv:p@s/s@db:6432/app encrypted")
    );
  });

  it("names the parts that are missing", async () => {
    expect(await written([{ DATABASE_HOST: "db", DATABASE_PASSWORD: "s" }])).toStrictEqual([
      "DATABASE_NAME: is required",
      "DATABASE_USER: is required"
    ]);
  });

  it.each([
    { setting: "DATABASE_PORT", value: "0" },
    { setting: "DATABASE_HOST", value: "/run/postgresql" },
    { setting: "DATABASE_SSLMODE", value: "prefer" }
  ])("refuses $setting=$value", ({ setting, value }) => {
    expect(settingsOf({ ...parts, [setting]: value })).toStrictEqual([setting]);
  });

  it("refuses a host that holds a login, without repeating it", () => {
    expect(problemsOf({ ...parts, DATABASE_HOST: "srv:secret@db" })).toStrictEqual([
      { message: noHost, setting: "DATABASE_HOST" }
    ]);
  });
});

describe("sources that are merged", () => {
  const file = { DATABASE_URL: "postgres://srv:filed@db:6432/app?sslmode=require" };
  const owner = { DATABASE_MAINTENANCE_URL: "postgres://own:owned@db:6432/app?sslmode=require" };

  it.each([
    { above: { DATABASE_NAME: "app2" }, expected: "srv:filed@db:6432/app2 encrypted", what: "a name" },
    { above: { DATABASE_HOST: "db2" }, expected: "srv:filed@db2:6432/app encrypted", what: "a host" },
    { above: { DATABASE_USER: "other" }, expected: "other:filed@db:6432/app encrypted", what: "a login" },
    { above: { DATABASE_PASSWORD: "new" }, expected: "srv:new@db:6432/app encrypted", what: "a password" },
    {
      above: { DATABASE_PASSWORD_FILE: "/f" },
      expected: "srv:file /f@db:6432/app encrypted",
      what: "a password file"
    },
    { above: { DATABASE_SSLMODE: "disable" }, expected: "srv:filed@db:6432/app", what: "an sslmode" },
    { above: { DATABASE_NAME: "" }, expected: "srv:filed@db:6432/app encrypted", what: "nothing, for an empty value" },
    {
      above: { DATABASE_URL: "postgres://srv2@db2/app2" },
      expected: "srv2:filed@db2:5432/app2 encrypted",
      what: "a URL, but for the password and the sslmode that it leaves out,"
    },
    {
      above: { DATABASE_URL: "postgres://srv2:new@db2:1/app2?sslmode=disable" },
      expected: "srv2:new@db2:1/app2",
      what: "a whole URL"
    }
  ])("$what replaces only itself in a URL below", async ({ above, expected }) => {
    expect(await written([above, file])).toStrictEqual(same(expected));
  });

  it("a URL replaces the parts below, and the password below stays", async () => {
    const below = { DATABASE_HOST: "db", DATABASE_NAME: "app", DATABASE_PASSWORD_FILE: "/f", DATABASE_USER: "srv" };

    expect(await written([{ DATABASE_URL: "postgres://srv2@db2/app2" }, below])).toStrictEqual(
      same("srv2:file /f@db2:5432/app2")
    );
  });

  it("takes each value from the strongest of three", async () => {
    expect(
      await written([{ DATABASE_NAME: "one" }, { DATABASE_NAME: "two", DATABASE_USER: "two" }, file])
    ).toStrictEqual(same("two:filed@db:6432/one encrypted"));
  });

  it.each([
    { above: { DATABASE_NAME: "app2" }, expected: "own:owned@db:6432/app2 encrypted", what: "a new database" },
    {
      above: { DATABASE_URL: "postgres://srv@db2/app2" },
      expected: "own:owned@db2:5432/app2 encrypted",
      what: "a new URL"
    },
    { above: { DATABASE_USER: "srv2" }, expected: "own:owned@db:6432/app encrypted", what: "not a new login" },
    {
      above: { DATABASE_MAINTENANCE_USER: "own2" },
      expected: "own2:owned@db:6432/app encrypted",
      what: "its own new login"
    },
    {
      above: { DATABASE_MAINTENANCE_URL: "postgres://own@direct/app", DATABASE_NAME: "app2" },
      expected: "own:owned@direct:5432/app encrypted",
      what: "its own new URL before the new database"
    }
  ])("the maintenance connection takes over $what", async ({ above, expected }) => {
    const [, maintenance] = await written([above, { ...file, ...owner }]);

    expect(maintenance).toBe(expected);
  });

  it("the maintenance login is on the server's database, with a password of its own", async () => {
    const login = { DATABASE_MAINTENANCE_USER: "own" };

    const [, maintenance] = await written([{ ...login, DATABASE_MAINTENANCE_PASSWORD: "owned" }, file]);

    expect(maintenance).toBe("own:owned@db:6432/app encrypted");
    expect(await written([login, file])).toStrictEqual([
      expect.stringContaining("DATABASE_MAINTENANCE_URL: set the password in exactly one of")
    ]);
  });

  it.each([
    { setting: "DATABASE_HOST", value: "db2" },
    { setting: "DATABASE_PORT", value: "6433" },
    { setting: "DATABASE_SSLMODE", value: "disable" }
  ])("refuses $setting beside a URL of the same source that gives another value", ({ setting, value }) => {
    expect(problemsOf({ ...file, [setting]: value })).toStrictEqual([
      { message: expect.stringContaining("and DATABASE_URL gives another: use one") as string, setting }
    ]);
  });

  it.each([
    { setting: "DATABASE_HOST", value: "db" },
    { setting: "DATABASE_PORT", value: "6432" },
    { setting: "DATABASE_SSLMODE", value: "require" }
  ])("takes $setting beside a URL of the same source that gives the same", async ({ setting, value }) => {
    expect(await written([{ ...file, [setting]: value }])).toStrictEqual(same("srv:filed@db:6432/app encrypted"));
  });

  it("refuses a password given twice in one source, also when both are the same", () => {
    expect(settingsOf({ ...file, DATABASE_PASSWORD: "filed" })).toStrictEqual(["DATABASE_URL"]);
  });

  it("takes an sslmode beside a URL of the same source that gives none", async () => {
    expect(await written([{ DATABASE_SSLMODE: "require", DATABASE_URL: "postgres://srv:s@db/app" }])).toStrictEqual(
      same("srv:s@db:5432/app encrypted")
    );
  });
});

describe("a wrong value", () => {
  const whole = { DATABASE_URL: "postgres://srv:s@db:6432/app" };

  it.each([
    { below: { DATABASE_URL: "postgres://srv:s@db/app?schema=public" }, what: "a URL below a URL" },
    { below: { DATABASE_PORT: "tcp://10.0.0.1:5432" }, what: "a port below a URL" },
    { below: { DATABASE_MAINTENANCE_URL: "not-a-url" }, what: "a maintenance URL below its login" },
    { below: { PORT: "none" }, what: "a port of the server below another" },
    { below: { ...whole, DATABASE_HOST: "other" }, what: "a second host of one source below a URL" }
  ])("that stronger sources replace is no problem: $what", ({ below }) => {
    const maintenance = { DATABASE_MAINTENANCE_PASSWORD: "o", DATABASE_MAINTENANCE_USER: "own" };

    expect(readConfig([{ ...whole, ...maintenance, PORT: "4000" }, below]).ok).toBe(true);
  });

  it("is no problem for the sslmode of a URL when a stronger source gives one", async () => {
    const below = { DATABASE_URL: "postgres://srv:s@db/app?sslmode=verify-ca" };

    expect(await written([{ ...whole, DATABASE_SSLMODE: "require" }, below])).toStrictEqual(
      same("srv:s@db:6432/app encrypted")
    );
  });

  it.each([
    { setting: "DATABASE_SSLMODE", value: "prefer" },
    { setting: "DATABASE_URL", value: "postgres://srv:s@db/app?sslmode=verify-ca" },
    { setting: "DATABASE_URL", value: "postgres://srv:s@db/app?schema=public&sslmode=require" },
    { setting: "DATABASE_URL", value: "postgres://srv:s@db/app?sslmode=require&schema=public" },
    { setting: "DATABASE_MAINTENANCE_URL", value: "not-a-url" }
  ])("that nothing replaces is a problem that names its source: $setting=$value", ({ setting, value }) => {
    const result = readConfig([whole, { [setting]: value }], { sourceNames: ["the environment", ".env"] });

    expect(result).toMatchObject({
      ok: false,
      problems: [{ message: expect.stringMatching(/ \(from \.env\)$/u) as string, setting }]
    });
  });
});

describe("a location does not show its secret", () => {
  it.each([
    {
      env: { DATABASE_HOST: "db", DATABASE_NAME: "app", DATABASE_PASSWORD: "setting-secret", DATABASE_USER: "app" },
      secret: "setting-secret",
      what: "a password setting"
    },
    {
      env: { DATABASE_URL: "postgres://app:url-secret@db/app" },
      secret: "url-secret",
      what: "a password in a URL"
    },
    {
      env: {
        DATABASE_URL: "postgres://app:app-password@db/app",
        SEED_KEY_HASH: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      },
      secret: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      what: "a seed key hash"
    }
  ])("shows no secret of $what when the configuration is printed", ({ env, secret }) => {
    const config = read(env);

    expect(JSON.stringify(config)).not.toContain(secret);
    expect(inspect(config, { depth: null })).not.toContain(secret);
  });
});
