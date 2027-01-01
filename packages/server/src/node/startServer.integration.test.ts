// What a start does to the database before it listens: it migrates or checks it, gives the server's login its rights and
// runs the boot checks of the modules, and what it refuses when it cannot.
import { describeCause, prepareDatabase } from "@thresholdkit/boot";
import {
  bootstrapOwner,
  type BootCheck,
  type Composition,
  defineComposition,
  defineModule,
  defineStructure,
  defineTenancy,
  GATEWAY_SCHEMA,
  INSTANCE_KIND,
  instanceOnly,
  structureErrors
} from "@thresholdkit/gateway";
import {
  catalogLockKey,
  componentTenancies,
  LEDGER_SCHEMA,
  type ReconcileMode,
  reconcileModes,
  type ReconcileResult,
  serverRightsLockKey,
  type TrackScoping,
  waitTransactionLock
} from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin, withTestDatabase } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { readConfig, settingNames } from "@thresholdkit/settings";
import { nook, ok } from "@thresholdkit/utilities";
import { type Kysely, sql } from "kysely";
import { EventEmitter } from "node:events";
import { afterEach, assert, describe, expect, vi } from "vite-plus/test";
import { z } from "zod";

import { startServer } from "./startServer";

const SECRET = "not-to-be-printed";
const LIBRARY_SCHEMA = "library";
const statuses = { ok: 200 } as const;
// Every server waits out its grace period when the test stops it.
const TWO_STOPS_MS = 60_000;

type Connection = TestDatabase["connection"];

const tenancy = defineTenancy({ schema: z.null() });
const composition = defineComposition({ modules: [], structure: instanceOnly, tenancy });

// As a later version of the app has: one more track to migrate.
const upgraded = defineComposition({
  modules: [
    defineModule({
      name: "library",
      scopeKinds: [INSTANCE_KIND],
      track: {
        name: "library",
        provider: {
          getMigrations: async () => ({
            "1_library": {
              up: async (db: Kysely<unknown>) => {
                await db.schema.createSchema(LIBRARY_SCHEMA).execute();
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
  tenancy
});

const withBootCheck = (bootCheck: BootCheck) =>
  defineComposition({
    modules: [defineModule({ bootCheck, name: "alarm", scopeKinds: [INSTANCE_KIND] })],
    structure: instanceOnly,
    tenancy
  });

const tenantSchema = z.object({ tenantId: z.string() }).brand<"Tenant">();

// A composition with a tenancy that keeps its tenants apart with storage of its own, whose reconcile is the test's. No
// request is made, so nothing is ever resolved or bound.
const withReconcile = (reconcile: NonNullable<TrackScoping["reconcile"]>) =>
  defineComposition({
    modules: [],
    structure: defineStructure<z.output<typeof tenantSchema>, typeof INSTANCE_KIND>({
      membershipKind: INSTANCE_KIND,
      resolve: async () => nook({ code: structureErrors.scopeUnavailable.code }),
      scopeKinds: [INSTANCE_KIND]
    }),
    tenancy: defineTenancy({
      schema: tenantSchema,
      separatedBy: {
        binding: { bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey },
        fields: { tenantId: true },
        scoping: {
          reconcile,
          track: {
            name: "tenancy_test",
            provider: { getMigrations: async () => ({}) },
            schema: "tenancy_test",
            tenancy: componentTenancies.instance
          },
          wrapMigrations: (provider) => provider
        }
      }
    })
  });

// The server logs in with `server`, and with a maintenance login of its own when `maintenance` says so.
const variablesOf = ({ maintenance, server }: { maintenance?: Connection; server: Connection }) => {
  const url = ({ database, host, port, user }: Connection) => `postgres://${user}@${host}:${port}/${database}`;

  return {
    [settingNames.databasePassword]: server.password,
    [settingNames.databaseUrl]: url(server),
    ...(maintenance && {
      [settingNames.databaseMaintenancePassword]: maintenance.password,
      [settingNames.databaseMaintenanceUrl]: url(maintenance)
    })
  };
};

type Start = <TenantRef, Kind extends string>(call: {
  app?: Composition<TenantRef, Kind>;
  variables: Record<string, string>;
}) => Promise<{
  output: () => string;
  server: Awaited<ReturnType<typeof startServer>>;
}>;

// A login with no right on any table, and starts whose servers are stopped before it is dropped.
const itWithStart = itWithDatabase.extend<{ serverLogin: Connection; start: Start }>({
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) }),
  // It names `serverLogin` so that its servers are stopped before the login is dropped.
  // oxlint-disable-next-line no-unused-vars
  start: async ({ serverLogin }, use) => {
    const servers: Awaited<ReturnType<typeof startServer>>[] = [];

    await use(async ({ app, variables }) => {
      const lines: string[] = [];
      const print = (...values: unknown[]) => {
        lines.push(values.join(" "));
      };
      const settings = readConfig([variables]);
      assert(settings.ok);
      const env = { ...settings.config, port: 0 };
      const output = { error: print, log: print };
      const signals = new EventEmitter();
      const server = await (app === undefined
        ? startServer({ composition, env, output, signals })
        : startServer({ composition: app, env, output, signals }));
      servers.push(server);

      return { output: () => lines.join("\n"), server };
    });

    await Promise.all(servers.map(async (server) => server?.stop()));
  }
});

const isMigrated = async (db: TestDatabase["db"], schema: string = LEDGER_SCHEMA) => {
  const { rows } = await sql`select 1 from pg_namespace where nspname = ${schema}`.execute(db);

  return rows.length > 0;
};

const ownersOf = async (db: TestDatabase["db"]) =>
  db
    .withTables<{ instance_owner: { subject: string } }>()
    .withSchema(GATEWAY_SCHEMA)
    .selectFrom("instance_owner")
    .selectAll()
    .execute();

// A start that fails sets the exit code, which would be the one of the test run.
afterEach(() => {
  process.exitCode = undefined;
});

describe("a start that migrates", () => {
  itWithStart("migrates an empty database and listens", async ({ database, start }) => {
    const { output, server } = await start({ variables: variablesOf({ server: database.connection }) });
    assert(server);

    const answer = await fetch(`http://127.0.0.1:${server.port}/status/db`);

    expect(answer.status).toBe(statuses.ok);
    expect(output()).toContain("Migrated the database.");
  });

  itWithStart(
    "gives the server's login the rights to serve a request with a key",
    async ({ database, serverLogin, start }) => {
      const { output, server } = await start({
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });
      assert(server);
      const keys: string[] = [];
      await bootstrapOwner({
        db: database.db,
        deliver: async (key) => {
          keys.push(key);
        },
        seedKeyHash: null
      });

      const answer = await fetch(`http://127.0.0.1:${server.port}/threshold/v1/roles`, {
        headers: { Authorization: `Bearer ${keys[0]}` }
      });

      expect(answer.status).toBe(statuses.ok);
      expect(output()).toContain(`Gave ${serverLogin.user} the rights of a server.`);
    }
  );

  itWithStart(
    "lets two servers start at once on an empty database",
    async ({ database, serverLogin, start }) => {
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const started = await Promise.all([start({ variables }), start({ variables })]);

      for (const { output, server } of started) {
        expect(server, output()).toBeDefined();
      }
    },
    TWO_STOPS_MS
  );
});

describe("a start with AUTO_MIGRATE off", () => {
  itWithStart("refuses pending migrations and leaves the database as it was", async ({ database, start }) => {
    const { output, server } = await start({
      variables: { ...variablesOf({ server: database.connection }), [settingNames.autoMigrate]: "false" }
    });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain(`${settingNames.autoMigrate}: is off`);
    expect(output()).toContain("migrations_pending");
    expect(await isMigrated(database.db)).toBe(false);
  });

  itWithStart(
    "starts on a current database",
    async ({ database, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ variables });

      const { output, server } = await start({ variables: { ...variables, [settingNames.autoMigrate]: "false" } });

      expect(server, output()).toBeDefined();
    },
    TWO_STOPS_MS
  );
});

const recording = (modes: ReconcileMode[]) =>
  vi.fn(async ({ mode }: { mode: ReconcileMode }): Promise<ReconcileResult> => {
    modes.push(mode);

    return ok();
  });

describe("a tenancy with storage of its own", () => {
  itWithStart(
    "is reconciled by a start that migrates, and only checked by one that does not",
    async ({ database, start }) => {
      const modes: ReconcileMode[] = [];
      const app = withReconcile(recording(modes));
      const variables = variablesOf({ server: database.connection });

      await start({ app, variables });
      await start({ app, variables: { ...variables, [settingNames.autoMigrate]: "false" } });

      expect(modes).toStrictEqual(["apply", "check"]);
    },
    TWO_STOPS_MS
  );

  itWithStart("stops the start when it refuses", async ({ database, start }) => {
    const app = withReconcile(async () => nook({ code: "rows_without_tenant" }));

    const { output, server } = await start({ app, variables: variablesOf({ server: database.connection }) });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain("rows_without_tenant");
  });
});

describe("the boot checks of the modules", () => {
  itWithStart("print a warning with its module and let the server start", async ({ database, start }) => {
    const app = withBootCheck(async () => ok({ warnings: ["the battery is low"] }));

    const { output, server } = await start({ app, variables: variablesOf({ server: database.connection }) });

    expect(server).toBeDefined();
    expect(output()).toContain("Warning: alarm: the battery is low");
  });

  itWithStart("stop the start with their code, before there is an owner", async ({ database, start }) => {
    const app = withBootCheck(async () => nook({ code: "smoke_detected" }));

    const { output, server } = await start({ app, variables: variablesOf({ server: database.connection }) });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain("alarm: the boot check refused the start: smoke_detected");
    expect(await ownersOf(database.db)).toStrictEqual([]);
  });
});

const mayReadOwners = async ({ db, role }: { db: TestDatabase["db"]; role: string }) => {
  const table = `${GATEWAY_SCHEMA}.instance_owner`;
  const { rows } = await sql<{ allowed: boolean }>`select
    has_table_privilege(${role}, ${table}, 'select') as allowed`.execute(db);

  return rows[0]?.allowed;
};

describe("the rights of the server's login", () => {
  itWithStart(
    "are given by a start that finds the database up to date",
    async ({ database, serverLogin, start }) => {
      await start({ variables: variablesOf({ server: database.connection }) });

      const { output } = await start({
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });

      expect(output()).toContain("The database is up to date.");
      expect(await mayReadOwners({ db: database.db, role: serverLogin.user })).toBe(true);
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "are not given by a start with AUTO_MIGRATE off",
    async ({ database, serverLogin, start }) => {
      await start({ variables: variablesOf({ server: database.connection }) });

      const { output, server } = await start({
        variables: {
          ...variablesOf({ maintenance: database.connection, server: serverLogin }),
          [settingNames.autoMigrate]: "false"
        }
      });

      expect(server, output()).toBeDefined();
      expect(await mayReadOwners({ db: database.db, role: serverLogin.user })).toBe(false);
    },
    TWO_STOPS_MS
  );

  itWithStart("are waited for while another start is giving them", async ({ database, serverLogin, start }) => {
    // Stands for the other start, which holds the lock while it gives the rights.
    const holder = await database.db.startTransaction().execute();
    await waitTransactionLock({ key: serverRightsLockKey, tx: holder });
    const starting = start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

    try {
      await vi.waitFor(
        async () => {
          const { rows } = await sql`select 1 from pg_locks
            join pg_database on pg_database.oid = pg_locks.database
            where datname = current_database() and locktype = 'advisory' and not granted`.execute(database.db);

          expect(rows).toHaveLength(1);
        },
        { timeout: 10_000 }
      );
    } finally {
      await holder.rollback().execute();
      // Also when the wait above failed, so that the server is there to be stopped.
      await starting;
    }

    const { output, server } = await starting;

    expect(server, output()).toBeDefined();
    expect(await mayReadOwners({ db: database.db, role: serverLogin.user })).toBe(true);
  });
});

describe("a database that is newer than the server", () => {
  itWithStart(
    "does not stop the start",
    async ({ database, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ app: upgraded, variables });

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(output()).toContain("The database is newer than this version");
    },
    TWO_STOPS_MS
  );
});

describe("a maintenance connection that cannot be used", () => {
  itWithStart("is named by its own settings, also with the login of the server", async ({ database, start }) => {
    const maintenance = { ...database.connection, port: 1 };

    const { output, server } = await start({
      variables: variablesOf({ maintenance, server: database.connection })
    });

    expect(server).toBeUndefined();
    expect(output()).toContain(
      `${settingNames.databaseMaintenanceUrl}, ${settingNames.databaseMaintenancePassword}: cannot connect: nothing answers`
    );
  });

  itWithStart(
    "is refused for a password file that is not there, before anything changes",
    async ({ database, start }) => {
      const { [settingNames.databaseMaintenancePassword]: _, ...variables } = variablesOf({
        maintenance: database.connection,
        server: database.connection
      });

      const { output, server } = await start({
        variables: { ...variables, [settingNames.databaseMaintenancePasswordFile]: "/no/such/file" }
      });

      expect(server).toBeUndefined();
      expect(output().split("\n")).toStrictEqual([
        expect.stringMatching(new RegExp(`^${settingNames.databaseMaintenancePasswordFile}: `, "u"))
      ]);
      expect(await isMigrated(database.db)).toBe(false);
    }
  );
});

describe("a refusal after a warning", () => {
  itWithStart("still prints the warning of the module before it", async ({ database, start }) => {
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
      tenancy
    });

    const { output } = await start({ app, variables: variablesOf({ server: database.connection }) });

    expect(output()).toContain("Warning: battery: the battery is low");
    expect(output()).toContain("alarm: the boot check refused the start: smoke_detected");
  });
});

describe("a server with only a login that does not own the tables", () => {
  itWithStart(
    "starts on a current database",
    async ({ database, serverLogin, start }) => {
      await start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

      const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

      expect(server, output()).toBeDefined();
      expect(output()).toContain("The database is up to date.");
    },
    TWO_STOPS_MS
  );

  itWithStart("is refused on an empty database", async ({ database, serverLogin, start }) => {
    const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain(`${settingNames.databaseMaintenanceUrl}: the login may not migrate the database`);
    expect(output()).not.toContain(serverLogin.password);
    expect(await isMigrated(database.db)).toBe(false);
  });

  itWithStart(
    "is refused after an upgrade that has migrations to run",
    async ({ database, serverLogin, start }) => {
      await start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

      const { output, server } = await start({ app: upgraded, variables: variablesOf({ server: serverLogin }) });

      expect(server).toBeUndefined();
      expect(output()).toContain(`${settingNames.databaseMaintenanceUrl}: the login may not migrate the database`);
      expect(await isMigrated(database.db, LIBRARY_SCHEMA)).toBe(false);
    },
    TWO_STOPS_MS
  );
});

describe("a lock that another session keeps", () => {
  itWithStart("ends the grant after its limit, with a hint", async ({ database, serverLogin }) => {
    const holder = await database.db.startTransaction().execute();

    try {
      await waitTransactionLock({ key: serverRightsLockKey, tx: holder });

      const refused: unknown = await prepareDatabase({
        composition,
        db: database.db,
        lockTimeoutMs: 200,
        mode: reconcileModes.apply,
        report: () => undefined,
        serverLogin: serverLogin.user
      }).catch((error: unknown) => error);

      expect(describeCause(refused)).toBe(
        "gave up waiting for a lock that another session holds. Try again once it is free (55P03)"
      );
    } finally {
      await holder.rollback().execute();
    }
  });
});

describe("a maintenance connection to another database at the same address", () => {
  itWithStart("is refused with both names, and neither database is migrated", async ({ database, start }) => {
    await withTestDatabase(async (other) => {
      const variables = variablesOf({ maintenance: other.connection, server: database.connection });

      const { output, server } = await start({ variables });

      expect(server).toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(output()).toContain(
        `${settingNames.databaseMaintenanceUrl}: names two databases at one host and port: ` +
          `${database.connection.database} for the server and ${other.connection.database} for the maintenance.`
      );
      expect(await isMigrated(database.db)).toBe(false);
      expect(await isMigrated(other.db)).toBe(false);
    });
  });
});

describe("a database that does not answer", () => {
  itWithStart("is refused with the name of the setting and without the password", async ({ database, start }) => {
    const server = { ...database.connection, host: "127.0.0.1", password: SECRET, port: 1 };

    const started = await start({ variables: variablesOf({ server }) });

    expect(started.server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(started.output()).toContain(
      `${settingNames.databaseUrl}, ${settingNames.databasePassword}: cannot connect: nothing answers`
    );
    expect(started.output()).not.toContain(SECRET);
  });
});
