// The setup as a person goes through it, with answers in place of the terminal, and as it runs on settings alone.
import {
  type BootCheck,
  defineComposition,
  defineModule,
  defineTenancy,
  GATEWAY_SCHEMA,
  INSTANCE_KIND,
  instanceOnly
} from "@thresholdkit/gateway";
import { componentTenancies, LEDGER_SCHEMA } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { createThreshold } from "@thresholdkit/server";
import { createSecrets, readConfig, settingNames, type SettingName } from "@thresholdkit/settings";
import { nook, ok } from "@thresholdkit/utilities";
import { type Kysely, sql } from "kysely";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { assert, describe, expect } from "vite-plus/test";
import { z } from "zod";

import { connectAs } from "./askPlan";
import { createMissing } from "./createMissing";
import { createLoginRole, dropDatabase, dropRole } from "./expressions/roles";
import { databaseExists, loginExists } from "./roleCatalog";
import { runSetup } from "./runSetup";
import { type SetupComposition } from "./setupInstance";
import { type AddressTarget, type Administrator, loginKinds, type SetupPrompts } from "./setupPrompts";
import { toDatabaseUrl } from "./toDatabaseUrl";

const LIBRARY_SCHEMA = "library";
const BOOKS_TABLE = "books";
const SECRET = "not-to-be-printed";
const MODE_BITS = 0o777;
const OWNER_ONLY = 0o600;
const READ_ONLY = 0o500;
const OWNER_DIRECTORY = 0o700;

type Connection = TestDatabase["connection"];

// With a table of a module's own, as an app that adds modules has.
const composition = defineComposition({
  modules: [
    defineModule({
      name: "library",
      scopeKinds: [INSTANCE_KIND],
      track: {
        name: "library",
        provider: {
          getMigrations: async () => ({
            "1_books": {
              up: async (db: Kysely<unknown>) => {
                await db.schema.createSchema(LIBRARY_SCHEMA).execute();
                await db
                  .withSchema(LIBRARY_SCHEMA)
                  .schema.createTable(BOOKS_TABLE)
                  .addColumn("title", "text")
                  .execute();
              }
            }
          })
        },
        schema: LIBRARY_SCHEMA,
        tenancy: componentTenancies.instance
      }
    })
  ],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

// A module that only adds its own names to the gateway's tables, so its track creates no schema.
const rowsOnly = defineComposition({
  modules: [
    defineModule({
      name: "badges",
      scopeKinds: [INSTANCE_KIND],
      track: {
        name: "badges",
        provider: {
          getMigrations: async () => ({
            "1_names": {
              up: async (db: Kysely<unknown>) => {
                await db
                  .$extendTables<{ permissions: { name: string } }>()
                  .withSchema(GATEWAY_SCHEMA)
                  .insertInto("permissions")
                  .values({ name: "badges:award" })
                  .execute();
              }
            }
          })
        },
        schema: "badges",
        tenancy: componentTenancies.instance
      }
    })
  ],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

const withBootCheck = (bootCheck: BootCheck) =>
  defineComposition({
    modules: [defineModule({ bootCheck, name: "alarm", scopeKinds: [INSTANCE_KIND] })],
    structure: instanceOnly,
    tenancy: defineTenancy({ schema: z.null() })
  });

// It has no right on any table.
const itWithServerLogin = itWithDatabase.extend<{ serverLogin: Connection }>({
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

// What the setup is to create, and where it writes. Dropped after the test.
type NewInstance = {
  database: string;
  directory: string;
  keyFile: string;
  owner: string;
  settingsFile: string;
  server: string;
};

const itWithNewInstance = itWithServerLogin.extend<{ target: NewInstance }>({
  // It names `serverLogin` so that the login is dropped after the database that it was granted rights in.
  // oxlint-disable-next-line no-unused-vars
  target: async ({ database, serverLogin }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "setup-"));
    const suffix = randomUUID().replaceAll("-", "");
    const names = { database: `db_${suffix}`, owner: `owner_${suffix}`, server: `server_new_${suffix}` };

    try {
      await use({
        ...names,
        directory,
        keyFile: join(directory, "owner.key"),
        settingsFile: join(directory, "settings.env")
      });
    } finally {
      await dropDatabase(names.database).execute(database.db);
      await dropRole(names.server).execute(database.db);
      await dropRole(names.owner).execute(database.db);
      await chmod(directory, OWNER_DIRECTORY);
      await rm(directory, { force: true, recursive: true });
    }
  }
});

// An administrator that is no superuser, as a managed PostgreSQL gives, and an owner login that it created before.
const itWithAdministrator = itWithNewInstance.extend<{ administrator: Administrator & { ownerPassword: string } }>({
  administrator: async ({ database, target }, use) => {
    const { host, port } = database.connection;
    const user = `admin_${randomUUID().replaceAll("-", "")}`;
    const password = randomUUID();
    const ownerPassword = randomUUID();
    await sql`create role ${sql.id(user)} login createdb createrole password ${sql.lit(password)}`.execute(database.db);

    try {
      const db = connectAs({ database: "postgres", encrypted: false, host, password, port, user });

      try {
        await createLoginRole({ login: target.owner, password: ownerPassword }).execute(db);
      } finally {
        await db.destroy();
      }

      await use({ host, ownerPassword, password, port, user });
    } finally {
      // A login that created another one may not be dropped before it on every version.
      await dropDatabase(target.database).execute(database.db);
      await dropRole(target.server).execute(database.db);
      await dropRole(target.owner).execute(database.db);
      await dropRole(user).execute(database.db);
    }
  }
});

// A person's answers. `passwords` holds what is typed for a login, nothing for one whose password is to be generated.
const answering = ({
  administrator,
  agrees = true,
  names,
  passwords = {}
}: {
  administrator: Administrator;
  agrees?: boolean;
  names: { database: string; owner: string; server: string };
  passwords?: Record<string, string>;
}): SetupPrompts => ({
  administrator: async () => administrator,
  confirm: async () => agrees,
  confirmAddress: async () => agrees,
  databaseName: async () => names.database,
  encrypt: async () => expect.fail("asked to encrypt a local connection"),
  loginName: async (kind) => (kind === loginKinds.owner ? names.owner : names.server),
  loginPassword: async ({ login }) => passwords[login] ?? ""
});

// For a run that must not ask anything.
const refusing: SetupPrompts = {
  administrator: async () => expect.fail("asked for the administrator"),
  confirm: async () => expect.fail("asked to confirm"),
  confirmAddress: async () => expect.fail("asked about the address"),
  databaseName: async () => expect.fail("asked for the database"),
  encrypt: async () => expect.fail("asked to encrypt"),
  loginName: async () => expect.fail("asked for a login"),
  loginPassword: async () => expect.fail("asked for a password")
};

const run = async ({
  app = composition,
  env = {},
  envFile,
  given,
  isTerminal = false,
  prompts = refusing,
  target: { keyFile, settingsFile }
}: {
  app?: SetupComposition;
  env?: Record<string, string>;
  envFile?: string;
  given?: Readonly<Partial<Record<SettingName, string>>>;
  isTerminal?: boolean;
  prompts?: SetupPrompts;
  target: NewInstance;
}) => {
  const lines: string[] = [];
  const result = await runSetup({
    composition: app,
    env,
    envFile,
    given,
    isTerminal,
    keyFile,
    prompts,
    report: (line) => lines.push(line),
    settingsFile
  });
  const problems = result.ok ? [] : result.problems.map(({ message, setting }) => `${setting}: ${message}`);

  return { ok: result.ok, output: [...lines, ...problems].join("\n") };
};

const exists = async (path: string) =>
  stat(path).then(
    () => true,
    () => false
  );

const nothingWasCreated = async ({
  db,
  target: { database, owner, server, settingsFile }
}: {
  db: TestDatabase["db"];
  target: NewInstance;
}) => {
  expect(await databaseExists({ db, name: database })).toBe(false);
  expect(await loginExists({ db, login: owner })).toBe(false);
  expect(await loginExists({ db, login: server })).toBe(false);
  expect(await exists(settingsFile)).toBe(false);
};

const urlOf = ({ database, host, password, port, user }: Connection) =>
  toDatabaseUrl({ database, host, password, port, user });

const twoLogins = ({ owner, server }: { owner: Connection; server: Connection }) => ({
  [settingNames.databaseMaintenanceUrl]: urlOf(owner),
  [settingNames.databaseUrl]: urlOf(server)
});

const isMigrated = async (db: TestDatabase["db"]) => {
  const { rows } = await sql`select 1 from pg_namespace where nspname = ${LEDGER_SCHEMA}`.execute(db);

  return rows.length > 0;
};

const mayRead = async ({ db, role }: { db: TestDatabase["db"]; role: string }) => {
  const table = `${GATEWAY_SCHEMA}.instance_owner`;
  const { rows } = await sql<{ allowed: boolean }>`select
    has_schema_privilege(${role}, ${GATEWAY_SCHEMA}, 'usage')
    and has_table_privilege(${role}, ${table}, 'select') as allowed`.execute(db);

  return rows[0]?.allowed;
};

describe("setting up by asking", () => {
  itWithNewInstance(
    "writes the settings and the first owner's key, readable by their owner only, and prints no secret",
    async ({ database, target }) => {
      const { ok, output } = await run({
        isTerminal: true,
        prompts: answering({ administrator: database.connection, names: target }),
        target
      });

      expect(ok).toBe(true);
      const key = await readFile(target.keyFile, "utf8");
      const settings = parseEnv(await readFile(target.settingsFile, "utf8"));
      const passwords = Object.values(settings).map((url) => new URL(url ?? "").password);

      for (const path of [target.settingsFile, target.keyFile]) {
        const { mode } = await stat(path);

        expect(mode & MODE_BITS).toBe(OWNER_ONLY);
      }
      expect(output).toContain(`Gave ${target.server} the rights of a server.`);

      for (const secret of [key, ...passwords]) {
        expect(output).not.toContain(secret);
      }
    }
  );

  itWithNewInstance(
    "takes an empty server to a running instance that answers the owner's key",
    async ({ database, target }) => {
      await run({
        isTerminal: true,
        prompts: answering({ administrator: database.connection, names: target }),
        target
      });
      const settings = readConfig([parseEnv(await readFile(target.settingsFile, "utf8"))]);
      assert(settings.ok);
      const read = await createSecrets({
        locations: { [settingNames.databasePassword]: settings.config.database.password },
        onReadError: () => undefined
      });
      assert(read.ok);
      const threshold = createThreshold({
        composition,
        config: settings.config,
        onPoolError: () => undefined,
        secrets: read.secrets
      });

      try {
        const answer = await threshold.act({
          action: composition.access.roles.list.name,
          credential: await readFile(target.keyFile, "utf8"),
          input: async () => ({ input: {}, ok: true }),
          requestId: randomUUID(),
          target: null
        });

        expect(answer).toMatchObject({ ok: true, result: { ok: true } });
      } finally {
        await threshold.close();
      }
    }
  );

  itWithNewInstance("run again, asks nothing and changes nothing", async ({ database, target }) => {
    await run({ isTerminal: true, prompts: answering({ administrator: database.connection, names: target }), target });
    const key = await readFile(target.keyFile, "utf8");
    const settings = await readFile(target.settingsFile, "utf8");

    const { ok, output } = await run({ isTerminal: true, target });

    expect(ok).toBe(true);
    expect(output).toContain("The database is up to date.");
    expect(output).toContain("The instance has an owner, so no key was made.");
    expect(await readFile(target.keyFile, "utf8")).toBe(key);
    expect(await readFile(target.settingsFile, "utf8")).toBe(settings);
  });

  itWithNewInstance(
    "takes an existing login with its password, and changes nothing with a wrong one",
    async ({ database, serverLogin, target }) => {
      const names = { ...target, server: serverLogin.user };
      const typing = (password: string) =>
        answering({ administrator: database.connection, names, passwords: { [serverLogin.user]: password } });

      const refused = await run({ isTerminal: true, prompts: typing(SECRET), target });

      expect(refused.ok).toBe(false);
      expect(refused.output).toContain(`${serverLogin.user}: cannot connect: the password was refused (28P01)`);
      expect(refused.output).not.toContain(SECRET);
      await nothingWasCreated({ db: database.db, target });

      const done = await run({ isTerminal: true, prompts: typing(serverLogin.password), target });

      expect(done.ok).toBe(true);
      expect(done.output).not.toContain(`Created the login ${serverLogin.user}`);
    }
  );

  itWithNewInstance(
    "changes nothing when the administrator may not create logins",
    async ({ database, serverLogin, target }) => {
      const { ok, output } = await run({
        isTerminal: true,
        prompts: answering({ administrator: serverLogin, names: target }),
        target
      });

      expect(ok).toBe(false);
      expect(output).toContain(`${serverLogin.user}: lacks the right to create logins`);
      await nothingWasCreated({ db: database.db, target });
    }
  );

  itWithNewInstance("changes nothing when a file is in the way of the first key", async ({ database, target }) => {
    await writeFile(target.keyFile, "kept");

    const { ok, output } = await run({
      isTerminal: true,
      prompts: answering({ administrator: database.connection, names: target }),
      target
    });

    expect(ok).toBe(false);
    expect(output).toContain(`${target.keyFile}: is in the way`);
    expect(await readFile(target.keyFile, "utf8")).toBe("kept");
    await nothingWasCreated({ db: database.db, target });
  });

  itWithNewInstance("changes nothing when the plan is not agreed to", async ({ database, target }) => {
    const { ok } = await run({
      isTerminal: true,
      prompts: answering({ administrator: database.connection, agrees: false, names: target }),
      target
    });

    expect(ok).toBe(true);
    await nothingWasCreated({ db: database.db, target });
  });
});

describe("setting up with arguments", () => {
  itWithNewInstance("asks nothing when they say it all", async ({ database, serverLogin, target }) => {
    const { host, port, user } = database.connection;
    const { ok, output } = await run({
      env: {
        APP_LOGIN: serverLogin.user,
        APP_SECRET: serverLogin.password,
        OWNER_SECRET: database.connection.password
      },
      given: {
        [settingNames.databaseHost]: host,
        [settingNames.databaseMaintenancePassword]: "{env:OWNER_SECRET}",
        [settingNames.databaseMaintenanceUser]: user,
        [settingNames.databaseName]: database.connection.database,
        [settingNames.databasePassword]: "{env:APP_SECRET}",
        [settingNames.databasePort]: String(port),
        [settingNames.databaseUser]: "{env:APP_LOGIN}"
      },
      isTerminal: true,
      target
    });

    expect(ok).toBe(true);
    expect(output).toContain("Created the first owner.");
    expect(output).not.toContain(serverLogin.password);
    expect(await mayRead({ db: database.db, role: serverLogin.user })).toBe(true);
  });

  itWithNewInstance(
    "on a terminal, asks before it uses a setting that was not among them",
    async ({ database, serverLogin, target }) => {
      const asked: AddressTarget[] = [];
      const { output } = await run({
        env: {
          APP_URL: urlOf(serverLogin),
          [settingNames.databaseMaintenanceUrl]: urlOf(database.connection)
        },
        given: { [settingNames.databaseUrl]: "{env:APP_URL}" },
        isTerminal: true,
        prompts: {
          ...refusing,
          confirmAddress: async (address) => {
            asked.push(address);

            return false;
          }
        },
        target
      });

      expect(asked.map(({ settings }) => settings)).toStrictEqual([[settingNames.databaseMaintenanceUrl]]);
      expect(output.split("\n").slice(1)).toStrictEqual(["Nothing was changed."]);
      expect(await isMigrated(database.db)).toBe(false);
    }
  );

  itWithNewInstance(
    "one of them changes one value of the file, for both logins, and the terminal asks about the rest",
    async ({ database, serverLogin, target }) => {
      const { password } = database.connection;
      const elsewhere = twoLogins({
        owner: { ...database.connection, database: "no_such_database", password: SECRET },
        server: { ...serverLogin, database: "no_such_database" }
      });
      await writeFile(
        target.settingsFile,
        Object.entries(elsewhere)
          .map(([name, value]) => `${name}=${value}`)
          .join("\n")
      );
      const asked: AddressTarget[] = [];
      const { ok, output } = await run({
        env: { OWNER_SECRET: password },
        given: {
          [settingNames.databaseMaintenancePassword]: "{env:OWNER_SECRET}",
          [settingNames.databaseName]: database.connection.database
        },
        isTerminal: true,
        prompts: {
          ...refusing,
          confirmAddress: async (address) => {
            asked.push(address);

            return true;
          }
        },
        target
      });

      expect(asked).toMatchObject([
        {
          database: database.connection.database,
          settings: [settingNames.databaseUrl, settingNames.databaseMaintenanceUrl]
        }
      ]);
      expect(output).toContain("Created the first owner.");
      expect(ok).toBe(true);
      expect(await isMigrated(database.db)).toBe(true);
    }
  );

  itWithNewInstance("on a terminal, names what they leave out and does not ask for it", async ({ target }) => {
    const { ok, output } = await run({
      given: { [settingNames.databaseHost]: "localhost" },
      isTerminal: true,
      target
    });

    expect(ok).toBe(false);
    expect(output).toContain(`${settingNames.databaseUser}: is required`);
  });

  itWithNewInstance(
    "on a terminal, asks about a variable that the file holds too, as about the file",
    async ({ database, serverLogin, target }) => {
      const settings = twoLogins({ owner: database.connection, server: serverLogin });
      await writeFile(
        target.settingsFile,
        Object.entries(settings)
          .map(([name, value]) => `${name}=${value}`)
          .join("\n")
      );
      const asked: AddressTarget[] = [];
      const { output } = await run({
        env: settings,
        given: { [settingNames.databaseHost]: database.connection.host },
        isTerminal: true,
        prompts: {
          ...refusing,
          confirmAddress: async (address) => {
            asked.push(address);

            return false;
          }
        },
        target
      });

      expect(asked.map(({ settings: named }) => named)).toStrictEqual([
        [settingNames.databaseUrl, settingNames.databaseMaintenanceUrl]
      ]);
      expect(output).toContain("Nothing was changed.");
      expect(await isMigrated(database.db)).toBe(false);
    }
  );
});

const toFile = (settings: Record<string, string>) =>
  Object.entries(settings)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");

// A file that `--env-file` names, which is not the default one.
const writeNamedFile = async ({ settings, target }: { settings: Record<string, string>; target: NewInstance }) => {
  const path = join(dirname(target.settingsFile), "named.env");
  await writeFile(path, toFile(settings));

  return path;
};

// Where nothing answers.
const leftover = (login: Connection) => urlOf({ ...login, database: "of_another_project", host: "127.0.0.1", port: 1 });

const inParts = ({ owner, server }: { owner: Connection; server: Connection }) => ({
  [settingNames.databaseHost]: owner.host,
  [settingNames.databaseMaintenancePassword]: owner.password,
  [settingNames.databaseMaintenanceUser]: owner.user,
  [settingNames.databaseName]: owner.database,
  [settingNames.databasePassword]: server.password,
  [settingNames.databasePort]: String(owner.port),
  [settingNames.databaseUser]: server.user
});

describe("setting up with a named file", () => {
  itWithNewInstance("takes its parts over a URL left in the environment", async ({ database, serverLogin, target }) => {
    const file = await writeNamedFile({
      settings: inParts({ owner: database.connection, server: serverLogin }),
      target
    });

    const { ok } = await run({
      env: { [settingNames.databaseUrl]: leftover(serverLogin) },
      envFile: file,
      target
    });

    expect(ok).toBe(true);
    expect(await isMigrated(database.db)).toBe(true);
    expect(await mayRead({ db: database.db, role: serverLogin.user })).toBe(true);
  });

  itWithNewInstance(
    "is not moved by a maintenance URL left in the environment, and takes from it what the file does not give",
    async ({ database, serverLogin, target }) => {
      const file = await writeNamedFile({
        settings: { [settingNames.databaseUrl]: urlOf(serverLogin) },
        target
      });

      const { ok } = await run({
        env: { [settingNames.databaseMaintenanceUrl]: leftover(database.connection) },
        envFile: file,
        target
      });

      expect(ok).toBe(true);
      expect(await isMigrated(database.db)).toBe(true);
    }
  );

  itWithNewInstance(
    "the environment still comes before the default file",
    async ({ database, serverLogin, target }) => {
      await writeFile(target.settingsFile, toFile(twoLogins({ owner: database.connection, server: serverLogin })));

      const { output } = await run({ env: { [settingNames.databaseUrl]: leftover(serverLogin) }, target });

      expect(output).toContain(`${settingNames.databaseUrl} (from the environment)`);
      expect(await isMigrated(database.db)).toBe(false);
    }
  );
});

describe("setting up by asking, as an administrator that is no superuser", () => {
  itWithAdministrator(
    "creates the database of an owner login that exists",
    async ({ administrator, database, target }) => {
      const prompts = answering({
        administrator,
        names: target,
        passwords: { [target.owner]: administrator.ownerPassword }
      });

      const { ok } = await run({ isTerminal: true, prompts, target });

      expect(ok).toBe(true);
      expect(await databaseExists({ db: database.db, name: target.database })).toBe(true);
    }
  );

  itWithAdministrator(
    "takes the membership back when a later step fails",
    async ({ administrator, database, target }) => {
      const prompts = answering({
        administrator,
        names: target,
        passwords: { [target.owner]: administrator.ownerPassword }
      });
      await chmod(target.directory, READ_ONLY);

      const { output } = await run({ isTerminal: true, prompts, target });
      // The grant that the setup made, and not the one that creating a login gives on 16 and later.
      const { rows } = await sql`select 1 from pg_auth_members
        where roleid = ${target.owner}::regrole and grantor = ${administrator.user}::regrole`.execute(database.db);

      expect(output).toContain("could not be created: EACCES. Nothing was changed.");
      expect(rows).toStrictEqual([]);
    }
  );
});

describe("setting up on settings alone", () => {
  itWithNewInstance(
    "refuses two databases at one host and port, before it asks or changes anything",
    async ({ database, serverLogin, target }) => {
      const { ok, output } = await run({
        env: twoLogins({ owner: database.connection, server: { ...serverLogin, database: "of_the_server" } }),
        isTerminal: true,
        target
      });

      expect(ok).toBe(false);
      expect(output).toBe(
        `${settingNames.databaseUrl} (from the environment), ${settingNames.databaseMaintenanceUrl} (from the ` +
          "environment): name two databases at one host and port: " +
          `of_the_server for the server and ${database.connection.database} for the maintenance. The setup would ` +
          "migrate one, and the server would start on the other. Give both the same database. Nothing was changed."
      );
      expect(await isMigrated(database.db)).toBe(false);
    }
  );

  itWithNewInstance(
    "refuses a database name of its own that another source gives",
    async ({ database, serverLogin, target }) => {
      const { host, port } = database.connection;
      await writeFile(
        target.settingsFile,
        [
          `${settingNames.databaseHost}=${host}`,
          `${settingNames.databasePort}=${port}`,
          `${settingNames.databaseName}=of_the_server`,
          `${settingNames.databaseUser}=${serverLogin.user}`,
          `${settingNames.databasePassword}=${serverLogin.password}`
        ].join("\n")
      );

      const { ok, output } = await run({
        env: { [settingNames.databaseMaintenanceUrl]: urlOf(database.connection) },
        target
      });

      expect(ok).toBe(false);
      expect(output).toContain(
        `${settingNames.databaseName} (from settings.env), ${settingNames.databaseMaintenanceUrl} (from the ` +
          "environment): name two databases at one host and port: of_the_server for the server"
      );
      expect(await isMigrated(database.db)).toBe(false);
    }
  );

  itWithNewInstance.for<{ address: Partial<Connection>; what: string }>([
    { address: { host: "pooler.invalid" }, what: "host" },
    { address: { port: 1 }, what: "port" }
  ])(
    "takes another name of the database behind another $what",
    async ({ address }, { database, serverLogin, target }) => {
      const server = { ...serverLogin, ...address, database: "of_the_pooler" };

      const { ok } = await run({ env: twoLogins({ owner: database.connection, server }), target });

      expect(ok).toBe(true);
      expect(await isMigrated(database.db)).toBe(true);
    }
  );

  itWithNewInstance(
    "says where it connects and whose password it takes before it connects, and holds no password",
    async ({ target }) => {
      const { output } = await run({
        env: {
          [settingNames.databaseMaintenanceUrl]: `postgres://owner:${SECRET}@127.0.0.1:1/owned`,
          [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost:2/served`
        },
        target
      });

      expect(output.split("\n")[0]).toBe(
        "Setting up database owned at host 127.0.0.1, port 1; login owner, with the password of " +
          "DATABASE_MAINTENANCE_URL (from the environment); the server uses database served at host localhost, port 2."
      );
      expect(output).not.toContain(SECRET);
    }
  );

  itWithNewInstance("on a terminal, asks with the facts that it said", async ({ target }) => {
    const asked: AddressTarget[] = [];
    await run({
      env: {
        [settingNames.databaseMaintenanceUrl]: `postgres://owner:${SECRET}@127.0.0.1:1/owned`,
        [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost:2/served`
      },
      isTerminal: true,
      prompts: {
        ...refusing,
        confirmAddress: async (address) => {
          asked.push(address);

          return false;
        }
      },
      target
    });

    expect(asked).toMatchObject([
      {
        database: "owned",
        host: "127.0.0.1",
        login: "owner",
        passwordSetting: `${settingNames.databaseMaintenanceUrl} (from the environment)`,
        port: 1,
        server: { database: "served", host: "localhost", port: 2 }
      }
    ]);
    expect(JSON.stringify(asked)).not.toContain(SECRET);
  });

  itWithNewInstance.for([
    { setting: settingNames.databaseName },
    { setting: settingNames.databaseUser },
    { setting: settingNames.databasePassword },
    { setting: settingNames.databaseMaintenanceUser }
  ])(
    "on a terminal, asks nothing while $setting is set and nothing says where the database is",
    async ({ setting }, { database, target }) => {
      const { ok, output } = await run({ env: { [setting]: "leftover" }, isTerminal: true, target });

      expect(ok).toBe(false);
      expect(output).toContain(`${setting}: is already set in the environment`);
      await nothingWasCreated({ db: database.db, target });
    }
  );

  itWithNewInstance(
    "lets the server's login write the tables of a module, and not change them",
    async ({ database, serverLogin, target }) => {
      const { ok } = await run({ env: twoLogins({ owner: database.connection, server: serverLogin }), target });
      const table = `${LIBRARY_SCHEMA}.${BOOKS_TABLE}`;
      const { rows } = await sql`select
        has_schema_privilege(${serverLogin.user}, ${LIBRARY_SCHEMA}, 'usage') as uses,
        has_table_privilege(${serverLogin.user}, ${table}, 'insert') as writes,
        has_table_privilege(${serverLogin.user}, ${table}, 'truncate') as truncates`.execute(database.db);

      expect(ok).toBe(true);
      expect(rows).toStrictEqual([{ truncates: false, uses: true, writes: true }]);
    }
  );

  itWithNewInstance(
    "goes through with a module whose migrations only write rows",
    async ({ database, serverLogin, target }) => {
      const env = twoLogins({ owner: database.connection, server: serverLogin });

      const { output } = await run({ app: rowsOnly, env, target });

      expect(output).toContain("Created the first owner.");
      expect(await mayRead({ db: database.db, role: serverLogin.user })).toBe(true);
    }
  );

  itWithNewInstance(
    "on a terminal, sets up the address of the environment only after a yes",
    async ({ database, serverLogin, target }) => {
      const env = twoLogins({ owner: database.connection, server: serverLogin });
      const asked: AddressTarget[] = [];
      const answer = (agrees: boolean): SetupPrompts => ({
        ...refusing,
        confirmAddress: async (address) => {
          asked.push(address);

          return agrees;
        }
      });

      const refused = await run({ env, isTerminal: true, prompts: answer(false), target });

      expect(refused.output.split("\n").slice(1)).toStrictEqual(["Nothing was changed."]);
      expect(await isMigrated(database.db)).toBe(false);
      expect(await exists(target.keyFile)).toBe(false);
      const { database: name, host, port, user } = database.connection;
      expect(asked).toStrictEqual([
        {
          database: name,
          host,
          login: user,
          passwordSetting: `${settingNames.databaseMaintenanceUrl} (from the environment)`,
          port,
          server: undefined,
          serverLogin: serverLogin.user,
          settings: [settingNames.databaseUrl, settingNames.databaseMaintenanceUrl]
        }
      ]);

      const agreed = await run({ env, isTerminal: true, prompts: answer(true), target });

      expect(agreed.output).toContain("Created the first owner.");
    }
  );

  itWithNewInstance(
    "drops what it can when a later step fails, and names what is left behind",
    async ({ database, target }) => {
      const { db } = database;
      const login = (name: string) => ({ exists: false, name, password: randomUUID() });

      const created = await createMissing({
        db,
        parts: {
          administrator: undefined,
          database: { exists: false, name: target.database },
          owner: login(target.owner),
          server: login(target.server)
        },
        report: () => undefined,
        // A template cannot be dropped, so neither can its owner.
        writeSettings: async () => {
          await sql`alter database ${sql.id(target.database)} is_template true`.execute(db);
          throw new Error("not written");
        }
      });
      await sql`alter database ${sql.id(target.database)} is_template false`.execute(db);

      assert(!created.ok);
      expect(created.leftBehind).toStrictEqual([`the database ${target.database}`, `the login ${target.owner}`]);
      expect(await loginExists({ db, login: target.server })).toBe(false);
    }
  );

  itWithNewInstance("without a terminal, asks nothing and names what is missing", async ({ target }) => {
    const { ok, output } = await run({ isTerminal: false, target });

    expect(ok).toBe(false);
    expect(output).toContain(`${settingNames.databaseUrl}: is required`);
  });

  itWithNewInstance(
    "gives the rights anew and makes no second key, with the key file there or gone",
    async ({ database, serverLogin, target }) => {
      const env = twoLogins({ owner: database.connection, server: serverLogin });
      await run({ env, target });
      const key = await readFile(target.keyFile, "utf8");
      // As after an upgrade that added a table.
      await sql`revoke all on all tables in schema ${sql.id(GATEWAY_SCHEMA)} from ${sql.id(serverLogin.user)}`.execute(
        database.db
      );

      const second = await run({ env, target });

      expect(second.ok).toBe(true);
      expect(await readFile(target.keyFile, "utf8")).toBe(key);
      expect(await mayRead({ db: database.db, role: serverLogin.user })).toBe(true);

      await rm(target.keyFile);
      const third = await run({ env, target });

      expect(third.ok).toBe(true);
      expect(await exists(target.keyFile)).toBe(false);
    }
  );

  itWithNewInstance(
    "leaves no owner when the key cannot be written, and a file in the way still stops it",
    async ({ database, serverLogin, target }) => {
      const env = twoLogins({ owner: database.connection, server: serverLogin });
      await chmod(target.directory, READ_ONLY);

      const failed = await run({ env, target });

      expect(failed.output).toContain(`${target.keyFile}: cannot be written: EACCES. No owner was created.`);

      // The database is migrated by now, and still has no owner.
      await chmod(target.directory, OWNER_DIRECTORY);
      await writeFile(target.keyFile, "kept");
      const blocked = await run({ env, target });

      expect(blocked.output).toContain(`${target.keyFile}: is in the way`);

      await rm(target.keyFile);
      const done = await run({ env, target });

      expect(done.output).toContain("Created the first owner.");
    }
  );

  itWithNewInstance(
    "names a server login that does not exist, with the SQL that creates it, and changes nothing",
    async ({ database, serverLogin, target }) => {
      const missing = { ...serverLogin, password: SECRET, user: "no_such_login" };

      const { ok, output } = await run({ env: twoLogins({ owner: database.connection, server: missing }), target });

      expect(ok).toBe(false);
      expect(output).toContain(
        `${settingNames.databaseUrl} (from the environment): the login no_such_login does not exist.`
      );
      expect(output).toContain('create role "no_such_login" login;');
      expect(output).not.toContain(SECRET);
      expect(await isMigrated(database.db)).toBe(false);
    }
  );

  itWithNewInstance("with one login for both, goes on, grants nothing and warns", async ({ database, target }) => {
    const { ok, output } = await run({
      env: { [settingNames.databaseUrl]: urlOf(database.connection) },
      target
    });

    expect(ok).toBe(true);
    expect(output).toContain("Warning: the server logs in as the owner of the tables");
    expect(output).toContain("Created the first owner.");
    expect(output).not.toContain("the rights of a server");
  });

  itWithNewInstance.for<{ env: (login: Connection) => Record<string, string>; expected: string; what: string }>([
    {
      env: (login) => ({ [settingNames.databaseUrl]: `${urlOf(login)}?sslmode=${SECRET}` }),
      expected: `${settingNames.databaseUrl}: has an unsupported sslmode`,
      what: "a URL with an unknown sslmode"
    },
    {
      env: (login) => ({ [settingNames.databaseUrl]: urlOf({ ...login, password: SECRET }) }),
      expected: `${settingNames.databaseUrl} (from the environment): cannot connect: the password was refused (28P01)`,
      what: "a password that is refused"
    },
    {
      env: () => ({
        [settingNames.databaseMaintenanceUrl]: `postgres://owner:${SECRET}@127.0.0.1:1/db`,
        [settingNames.databaseUrl]: `postgres://app:${SECRET}@127.0.0.1:1/db`
      }),
      expected: `${settingNames.databaseMaintenanceUrl} (from the environment): cannot connect: nothing answers`,
      what: "a database that does not answer"
    }
  ])("refuses and names the setting for $what", async ({ env, expected }, { serverLogin, target }) => {
    const { ok, output } = await run({ env: env(serverLogin), target });

    expect(ok).toBe(false);
    expect(output).toContain(expected);
    expect(output).not.toContain(SECRET);
  });

  itWithNewInstance("names the source of each setting of a database that does not answer", async ({ target }) => {
    await writeFile(target.settingsFile, `${settingNames.databaseUrl}=postgres://app@127.0.0.1:1/db\n`);

    const { output } = await run({ env: { [settingNames.databasePassword]: SECRET }, target });

    expect(output).toContain(
      "DATABASE_URL (from settings.env), DATABASE_PASSWORD (from the environment): cannot connect: nothing answers"
    );
    expect(output).not.toContain(SECRET);
  });
});

describe("the boot checks of the modules", () => {
  itWithNewInstance("print a warning with its module and let the setup finish", async ({ database, target }) => {
    const app = withBootCheck(async () => ok({ warnings: ["the battery is low"] }));

    const { ok: isDone, output } = await run({
      app,
      env: { [settingNames.databaseUrl]: urlOf(database.connection) },
      target
    });

    expect(isDone).toBe(true);
    expect(output).toContain("Warning: alarm: the battery is low");
  });

  itWithNewInstance(
    "refuse the setup with their code, before an owner or a key exists",
    async ({ database, target }) => {
      const app = withBootCheck(async () => nook({ code: "smoke_detected" }));

      const { ok: isDone, output } = await run({
        app,
        env: { [settingNames.databaseUrl]: urlOf(database.connection) },
        target
      });
      const { rows } = await sql`select 1 from ${sql.table(`${GATEWAY_SCHEMA}.instance_owner`)}`.execute(database.db);

      expect(isDone).toBe(false);
      expect(output).toContain("alarm: the boot check refused the setup: smoke_detected. No owner was created.");
      expect(rows).toStrictEqual([]);
      expect(await exists(target.keyFile)).toBe(false);
    }
  );

  itWithNewInstance("print the warning of the module before the one that refuses", async ({ database, target }) => {
    const app = defineComposition({
      modules: [
        defineModule({
          bootCheck: async () => ok({ warnings: ["the battery is low"] }),
          name: "battery",
          scopeKinds: [INSTANCE_KIND]
        }),
        defineModule({
          bootCheck: async () => nook({ code: "smoke_detected" }),
          name: "alarm",
          scopeKinds: [INSTANCE_KIND]
        })
      ],
      structure: instanceOnly,
      tenancy: defineTenancy({ schema: z.null() })
    });

    const { output } = await run({ app, env: { [settingNames.databaseUrl]: urlOf(database.connection) }, target });

    expect(output).toContain("Warning: battery: the battery is low");
    expect(output).toContain("alarm: the boot check refused the setup: smoke_detected");
  });
});
