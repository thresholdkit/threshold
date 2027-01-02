// What a start does to the database before it listens: it migrates or checks it, gives the server's login its rights and
// runs the boot checks of the modules, and what it refuses when it cannot. The first owner has a file of its own.
import { describeCause, prepareDatabase } from "@thresholdkit/boot";
import { composition, tenancy } from "@thresholdkit/community";
import {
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
import { countLockWaiters, schemaExists, type TestDatabase, withTestDatabase } from "@thresholdkit/postgres-testkit";
import { settingNames } from "@thresholdkit/settings";
import { nook, ok } from "@thresholdkit/utilities";
import { type Kysely } from "kysely";
import { readFile } from "node:fs/promises";
import { assert, describe, expect, vi } from "vite-plus/test";
import { z } from "zod";

import { itWithStart, resetExitCodeAfterEach, variablesOf, withBootCheck } from "./startServer.testUtils";

const SECRET = "not-to-be-printed";
const LIBRARY_SCHEMA = "library";
const statuses = { ok: 200 } as const;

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

const isMigrated = async (db: TestDatabase["db"], schema: string = LEDGER_SCHEMA) => schemaExists({ db, schema });

const ownersOf = async (db: TestDatabase["db"]) =>
  db
    .withTables<{ instance_owner: { subject: string } }>()
    .withSchema(GATEWAY_SCHEMA)
    .selectFrom("instance_owner")
    .selectAll()
    .execute();

resetExitCodeAfterEach();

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
    async ({ database, keyFile, serverLogin, start }) => {
      const { output, server } = await start({
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });
      assert(server);

      const answer = await fetch(`http://127.0.0.1:${server.port}/threshold/v1/roles`, {
        headers: { Authorization: `Bearer ${await readFile(keyFile, "utf8")}` }
      });

      expect(answer.status).toBe(statuses.ok);
      expect(output()).toContain(`Gave ${serverLogin.user} the rights of a server.`);
    }
  );
});

describe("a start with AUTO_MIGRATE off", () => {
  itWithStart("refuses pending migrations and leaves the database as it was", async ({ database, start }) => {
    const { output, server } = await start({
      variables: { ...variablesOf({ server: database.connection }), [settingNames.autoMigrate]: "false" }
    });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain("AUTO_MIGRATE: is off");
    expect(output()).toContain("migrations_pending");
    expect(await isMigrated(database.db)).toBe(false);
  });

  itWithStart("starts on a current database", async ({ database, start }) => {
    const variables = variablesOf({ server: database.connection });
    await start({ variables });

    const { output, server } = await start({ variables: { ...variables, [settingNames.autoMigrate]: "false" } });

    expect(server, output()).toBeDefined();
  });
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
    }
  );

  itWithStart("gets the server's login its rights", async ({ database, serverLogin, start }) => {
    const app = withReconcile(async () => ok());

    const { output } = await start({
      app,
      variables: variablesOf({ maintenance: database.connection, server: serverLogin })
    });

    expect(output()).toContain(`Gave ${serverLogin.user} the rights of a server.`);
  });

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
  const { allowed } = await db
    .selectNoFrom((eb) =>
      eb.fn<boolean>("has_table_privilege", [eb.val(role), eb.val(table), eb.val("select")]).as("allowed")
    )
    .executeTakeFirstOrThrow();

  return allowed;
};

describe("the rights of the server's login", () => {
  itWithStart("are given by a start that finds the database up to date", async ({ database, serverLogin, start }) => {
    await start({ variables: variablesOf({ server: database.connection }) });

    const { output } = await start({
      variables: variablesOf({ maintenance: database.connection, server: serverLogin })
    });

    expect(output()).toContain("The database is up to date.");
    expect(await mayReadOwners({ db: database.db, role: serverLogin.user })).toBe(true);
  });

  itWithStart("are not given by a start with AUTO_MIGRATE off", async ({ database, serverLogin, start }) => {
    await start({ variables: variablesOf({ server: database.connection }) });

    const { output, server } = await start({
      variables: {
        ...variablesOf({ maintenance: database.connection, server: serverLogin }),
        [settingNames.autoMigrate]: "false"
      }
    });

    expect(server, output()).toBeDefined();
    expect(await mayReadOwners({ db: database.db, role: serverLogin.user })).toBe(false);
  });

  itWithStart("are waited for while another start is giving them", async ({ database, serverLogin, start }) => {
    // Stands for the other start, which holds the lock while it gives the rights.
    const holder = await database.db.startTransaction().execute();
    await waitTransactionLock({ key: serverRightsLockKey, tx: holder });
    const starting = start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

    try {
      await vi.waitFor(
        async () => {
          expect(await countLockWaiters({ db: database.db, lockType: "advisory" })).toBe(1);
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
  itWithStart("does not stop the start", async ({ database, start }) => {
    const variables = variablesOf({ server: database.connection });
    await start({ app: upgraded, variables });

    const { output, server } = await start({ variables });

    expect(server, output()).toBeDefined();
    expect(output()).toContain("The database is newer than this version");
  });
});

describe("a maintenance connection that cannot be used", () => {
  itWithStart("is named by its own settings, also with the login of the server", async ({ database, start }) => {
    const maintenance = { ...database.connection, port: 1 };

    const { output, server } = await start({
      variables: variablesOf({ maintenance, server: database.connection })
    });

    expect(server).toBeUndefined();
    expect(output()).toContain(
      "DATABASE_MAINTENANCE_URL, DATABASE_MAINTENANCE_PASSWORD: cannot connect: nothing answers"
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
      expect(output().split("\n")).toStrictEqual([expect.stringMatching(/^DATABASE_MAINTENANCE_PASSWORD_FILE: /u)]);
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
  itWithStart("starts on a current database", async ({ database, serverLogin, start }) => {
    await start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

    const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

    expect(server, output()).toBeDefined();
    expect(output()).toContain("The database is up to date.");
  });

  itWithStart("is refused on an empty database", async ({ database, serverLogin, start }) => {
    const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain("DATABASE_MAINTENANCE_URL: the login may not migrate the database");
    expect(output()).not.toContain(serverLogin.password);
    expect(await isMigrated(database.db)).toBe(false);
  });

  itWithStart("is refused after an upgrade that has migrations to run", async ({ database, serverLogin, start }) => {
    await start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });

    const { output, server } = await start({ app: upgraded, variables: variablesOf({ server: serverLogin }) });

    expect(server).toBeUndefined();
    expect(output()).toContain("DATABASE_MAINTENANCE_URL: the login may not migrate the database");
    expect(await isMigrated(database.db, LIBRARY_SCHEMA)).toBe(false);
  });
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
        "DATABASE_MAINTENANCE_URL: names two databases at one host and port: " +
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
    expect(started.output()).toContain("DATABASE_URL, DATABASE_PASSWORD: cannot connect: nothing answers");
    expect(started.output()).not.toContain(SECRET);
  });
});
