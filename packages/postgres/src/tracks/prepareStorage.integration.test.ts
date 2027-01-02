import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

// Servers start safely: what a start applies, refuses and leaves behind, proven on the real ledgers, locks and logins.
import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { createItWithServerLogin, itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import {
  Kysely,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type RootOperationNode,
  type TableNode,
  type UnknownRow,
  OperationNodeTransformer,
  PostgresDialect,
  sql
} from "kysely";
import { type Migration, type MigrationProvider } from "kysely/migration";
import { describe, expect, it } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { arrayAgg } from "../expressions/arrayAgg";
import { defineTrackScoping } from "../tenants/defineTrackScoping";
import { type ReconcileMode, reconcileModes, type TrackScoping } from "../tenants/storageHooks";
import { type ComponentDescriptor, componentTenancies, defineComponentDescriptor } from "./componentDescriptor";
import { LEDGER_SCHEMA, readLedgers } from "./ledgers";
import { prepareStorage } from "./prepareStorage";
import { trackOf, untilLockIsAwaited } from "./tracks.testUtils";

const ENGINE_MIGRATION = "1796855800165_widgets";
const POLICY_SCHEMA = "tenancy_alpha";
const POLICY_MIGRATION = "1796855800166_schema";

class SchemaGuard extends OperationNodeTransformer {
  protected override transformTable(node: TableNode): TableNode {
    const schema = node.table.schema?.name;

    if (schema !== ENGINE_SCHEMA) {
      throw new Error(`Query touched a table outside the engine schema: ${schema ?? "(none)"}`);
    }

    return super.transformTable(node);
  }
}

const guard: KyselyPlugin = {
  transformQuery: ({ node }: PluginTransformQueryArgs): RootOperationNode =>
    new SchemaGuard().transformNode(node as OperationNode) as RootOperationNode,
  transformResult: async ({ result }: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> => result
};

const engineMigration: Migration = {
  up: async (db: Kysely<unknown>) => {
    await db.schema.createSchema(ENGINE_SCHEMA).execute();
    await db.withSchema(ENGINE_SCHEMA).schema.createTable("widgets").addColumn("label", "text").execute();
  }
};

const guardProvider = ({ provider }: { provider: MigrationProvider }): MigrationProvider => ({
  getMigrations: async () => {
    const migrations = await provider.getMigrations();

    return Object.fromEntries(
      Object.entries(migrations).map(([name, migration]) => [
        name,
        { ...migration, up: (db: Kysely<unknown>) => migration.up(db.withPlugin(guard)) }
      ])
    );
  }
});

const engine = defineComponentDescriptor({
  name: "engine",
  provider: { getMigrations: async () => ({ [ENGINE_MIGRATION]: engineMigration }) },
  schema: ENGINE_SCHEMA,
  tenancy: componentTenancies.scoped
});

const policyTrack = defineComponentDescriptor({
  name: POLICY_SCHEMA,
  provider: {
    getMigrations: async () => ({
      [POLICY_MIGRATION]: { up: async (db: Kysely<unknown>) => db.schema.createSchema(POLICY_SCHEMA).execute() }
    })
  },
  schema: POLICY_SCHEMA,
  tenancy: componentTenancies.instance
});

const guardingScoping = defineTrackScoping({
  track: policyTrack,
  wrapMigrations: (provider) => guardProvider({ provider })
});

type LedgerTables = Record<`${typeof LEDGER_SCHEMA}.engine_migrations`, { name: string }>;

const THINGS_SCHEMA = "things";
const GOOD_SCHEMA = "good";
const BAD_SCHEMA = "bad";
const LAST_SCHEMA = "last";

const SERVERS = 3;
const TERMINATE_TIMEOUT_MS = 5000;

const creating = (schema: string): Migration => ({
  up: async (db: Kysely<unknown>) => db.schema.createSchema(schema).execute()
});

const start = ({
  components,
  db,
  mode = reconcileModes.apply,
  scoping = null
}: {
  components: ReadonlyList<ComponentDescriptor>;
  db: Kysely<unknown>;
  mode?: ReconcileMode;
  scoping?: Nullable<TrackScoping>;
}) => prepareStorage({ components, db, mode, scoping });

const startThings = ({ db, migrations }: { db: Kysely<unknown>; migrations: Record<string, Migration> }) =>
  start({ components: [trackOf({ migrations, name: THINGS_SCHEMA })], db });

const schemasOf = async (db: Kysely<unknown>) => {
  const schemas = await db.introspection.getSchemas();

  return schemas.map(({ name }) => name);
};

const things = trackOf({ migrations: { "1_things": creating(THINGS_SCHEMA) }, name: THINGS_SCHEMA });

const scopedThings = trackOf({
  migrations: { "1_things": creating(THINGS_SCHEMA) },
  name: THINGS_SCHEMA,
  tenancy: componentTenancies.scoped
});

const scopingOf = ({
  reconcile,
  wrapMigrations = (provider) => provider
}: {
  reconcile?: TrackScoping["reconcile"];
  wrapMigrations?: TrackScoping["wrapMigrations"];
} = {}) =>
  defineTrackScoping({
    reconcile,
    track: trackOf({ migrations: { "1_policy": creating(POLICY_SCHEMA) }, name: POLICY_SCHEMA }),
    wrapMigrations
  });

// Three tracks, of which the second fails in its second migration until it is repaired.
const failingUpgrade = () => {
  const runs: string[] = [];
  let broken = true;
  const counted = (schema: string): Migration => ({
    up: async (db: Kysely<unknown>) => {
      runs.push(schema);
      await db.schema.createSchema(schema).execute();
    }
  });
  const components = [
    trackOf({ migrations: { "1_good": counted(GOOD_SCHEMA) }, name: GOOD_SCHEMA }),
    trackOf({
      migrations: {
        "1_bad": counted(BAD_SCHEMA),
        "2_divide": {
          up: async (db: Kysely<unknown>) => {
            if (broken) {
              await sql`select 1 / 0`.execute(db);
            }
          }
        }
      },
      name: BAD_SCHEMA
    }),
    trackOf({ migrations: { "1_last": counted(LAST_SCHEMA) }, name: LAST_SCHEMA })
  ];
  const repair = () => {
    broken = false;
  };

  return { components, repair, runs };
};

describe("a start that upgrades the database", () => {
  itWithDatabase("a failing migration keeps nothing of its track and names the track", async ({ database: { db } }) => {
    const { components } = failingUpgrade();

    const result = await start({ components, db });
    const ledgers = await readLedgers({ db });
    const schemas = await schemasOf(db);

    expect(result).toMatchObject({
      cause: { code: "22012" },
      code: "track_migration_failed",
      ok: false,
      tracks: [BAD_SCHEMA]
    });
    expect(Object.fromEntries(ledgers)).toStrictEqual({ [BAD_SCHEMA]: [], [GOOD_SCHEMA]: ["1_good"] });
    expect(schemas).toContain(GOOD_SCHEMA);
    expect(schemas).not.toContain(BAD_SCHEMA);
    expect(schemas).not.toContain(LAST_SCHEMA);
  });

  itWithDatabase("the next start completes only what is pending", async ({ database: { db } }) => {
    const { components, repair, runs } = failingUpgrade();

    await start({ components, db });
    repair();
    const result = await start({ components, db });

    expect(result).toMatchObject({ ok: true });
    // The failed track's first migration was rolled back, so it runs again.
    expect(runs).toStrictEqual([GOOD_SCHEMA, BAD_SCHEMA, BAD_SCHEMA, LAST_SCHEMA]);
    expect(Object.fromEntries(await readLedgers({ db }))).toStrictEqual({
      [BAD_SCHEMA]: ["1_bad", "2_divide"],
      [GOOD_SCHEMA]: ["1_good"],
      [LAST_SCHEMA]: ["1_last"]
    });
  });

  itWithDatabase(
    "a connection lost during a migration keeps nothing, and the next start migrates",
    async ({ database: { connection, db } }) => {
      const { password, ...target } = connection;
      const pool = createPool({
        connection: { ...target, ssl: false },
        limits: { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 2, maxLifetimeSeconds: 60 },
        password: async () => password
      });

      pool.on("error", () => undefined);

      const server = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
      let lose = true;
      const migrations: Record<string, Migration> = {
        "1_things": {
          up: async (tx: Kysely<unknown>) => {
            await tx.schema.createSchema(THINGS_SCHEMA).execute();

            if (lose) {
              const { pid } = await tx
                .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid", []).as("pid"))
                .executeTakeFirstOrThrow();

              // With a timeout it returns only once the backend is gone.
              await db
                .selectNoFrom((eb) =>
                  eb.fn<boolean>("pg_terminate_backend", [eb.val(pid), eb.val(TERMINATE_TIMEOUT_MS)]).as("terminated")
                )
                .execute();
            }
          }
        }
      };

      try {
        const lost = await startThings({ db: server, migrations });
        const schemas = await schemasOf(db);

        lose = false;
        const next = await startThings({ db: server, migrations });

        expect(lost).toMatchObject({ code: "track_migration_failed", ok: false });
        expect(schemas).not.toContain(THINGS_SCHEMA);
        expect(next).toMatchObject({ ok: true, state: "codeAhead" });
      } finally {
        await server.destroy();
      }
    }
  );

  itWithDatabase("the policy track is migrated before the scoped tracks", async ({ database: { db } }) => {
    const usesPolicy = trackOf({
      migrations: {
        "1_things": {
          up: async (tx: Kysely<unknown>) =>
            tx.schema.withSchema(POLICY_SCHEMA).createTable("grants").addColumn("id", "uuid").execute()
        }
      },
      name: THINGS_SCHEMA,
      tenancy: componentTenancies.scoped
    });

    expect(await start({ components: [usesPolicy], db, scoping: scopingOf() })).toMatchObject({ ok: true });
  });

  itWithDatabase("only the migrations of scoped tracks are rewritten", async ({ database: { db } }) => {
    const rewritten: string[] = [];
    const scoping = scopingOf({
      wrapMigrations: (provider) => ({
        getMigrations: async () =>
          Object.fromEntries(
            Object.entries(await provider.getMigrations()).map(([name, migration]) => [
              name,
              {
                up: async (tx: Kysely<unknown>) => {
                  rewritten.push(name);
                  await migration.up(tx);
                }
              }
            ])
          )
      })
    });
    const instance = trackOf({ migrations: { "1_good": creating(GOOD_SCHEMA) }, name: GOOD_SCHEMA });

    const result = await start({ components: [scopedThings, instance], db, scoping });

    expect(result).toMatchObject({ ok: true });
    expect(rewritten).toStrictEqual(["1_things"]);
  });
});

describe("a start that must not change the database", () => {
  itWithDatabase("check mode refuses pending migrations and writes nothing", async ({ database: { db } }) => {
    const before = await schemasOf(db);
    const result = await start({ components: [things], db, mode: reconcileModes.check });

    expect(result).toStrictEqual({ code: "migrations_pending", ok: false, tracks: [THINGS_SCHEMA] });
    expect(await schemasOf(db)).toStrictEqual(before);
  });

  itWithDatabase("a track with the reserved prefix is refused and nothing is written", async ({ database: { db } }) => {
    const before = await schemasOf(db);
    const misnamed = trackOf({ migrations: { "1_policy": creating(POLICY_SCHEMA) }, name: POLICY_SCHEMA });

    const result = await start({ components: [misnamed], db });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: [POLICY_SCHEMA] });
    expect(await schemasOf(db)).toStrictEqual(before);
  });

  itWithDatabase("a database set up without the policy is refused to a start with it", async ({ database: { db } }) => {
    await start({ components: [scopedThings], db });

    const result = await start({ components: [scopedThings], db, scoping: scopingOf() });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: [THINGS_SCHEMA] });
    expect(await schemasOf(db)).not.toContain(POLICY_SCHEMA);
  });

  createItWithServerLogin({
    prepare: ({ db }) => start({ components: [things], db }),
    schemas: [THINGS_SCHEMA]
  })("a login that cannot read the ledgers is refused, not taken for an empty database", async ({ server }) => {
    await expect(start({ components: [things], db: server.db })).rejects.toMatchObject({ code: "42501" });
  });

  itWithDatabase(
    "a database ahead of the code starts without migrating or reconciling",
    async ({ database: { db } }) => {
      const reconciled: ReconcileMode[] = [];
      const scoping = scopingOf({
        reconcile: async ({ mode }) => {
          reconciled.push(mode);

          return { ok: true };
        }
      });
      const newer = trackOf({
        migrations: { "1_things": creating(THINGS_SCHEMA), "2_more": creating(GOOD_SCHEMA) },
        name: THINGS_SCHEMA,
        tenancy: componentTenancies.scoped
      });

      await start({ components: [newer], db, scoping });
      reconciled.length = 0;
      const result = await start({ components: [scopedThings], db, scoping });

      expect(result).toMatchObject({ ok: true, state: "databaseAhead" });
      expect(reconciled).toStrictEqual([]);
    }
  );
});

describe("the reconcile of a start", () => {
  itWithDatabase("runs after the tracks of an upgrade", async ({ database: { db } }) => {
    const seen: string[][] = [];
    const scoping = scopingOf({
      reconcile: async (input) => {
        seen.push(await schemasOf(input.db));

        return { ok: true };
      }
    });

    await start({ components: [scopedThings], db, scoping });

    expect(seen).toStrictEqual([expect.arrayContaining([THINGS_SCHEMA])]);
  });

  itWithDatabase.for<[ReconcileMode]>([["apply"], ["check"]])(
    "of a current database gets the mode %s and the scoped schemas only",
    async ([mode], { database: { db } }) => {
      const calls: { mode: ReconcileMode; schemas: ReadonlyList<string> }[] = [];
      const scoping = scopingOf({
        reconcile: async (input) => {
          calls.push({ mode: input.mode, schemas: input.schemas });

          return { ok: true };
        }
      });
      const instance = trackOf({ migrations: { "1_good": creating(GOOD_SCHEMA) }, name: GOOD_SCHEMA });
      const components = [scopedThings, instance];

      await start({ components, db, scoping });
      calls.length = 0;
      await start({ components, db, mode, scoping });

      expect(calls).toStrictEqual([{ mode, schemas: [THINGS_SCHEMA] }]);
    }
  );

  itWithDatabase("that refuses refuses the start with its code", async ({ database: { db } }) => {
    const scoping = scopingOf({ reconcile: async () => ({ code: "fixture_not_enforced", ok: false }) });

    const result = await start({ components: [scopedThings], db, scoping });

    expect(result).toStrictEqual({ code: "fixture_not_enforced", ok: false, tracks: [] });
  });

  itWithDatabase("does not run when a migration failed", async ({ database: { db } }) => {
    let reconciled = false;
    const scoping = scopingOf({
      reconcile: async () => {
        reconciled = true;

        return { ok: true };
      }
    });

    const result = await start({ components: failingUpgrade().components, db, scoping });

    expect(result).toMatchObject({ code: "track_migration_failed", ok: false });
    expect(reconciled).toBe(false);
  });
});

// Kysely's Migrator adds its own schema plugin to its ledger queries; only a real run proves the policy's wrapper never
// touches the ledger tables.
describe("prepareStorage against Postgres", () => {
  it("a wrapper that throws outside the engine schema still migrates the ledger", async () => {
    await withTestDatabase(async ({ db }) => {
      const first = await prepareStorage({
        components: [engine],
        db,
        mode: reconcileModes.apply,
        scoping: guardingScoping
      });
      const { applied } = await db
        .withTables<LedgerTables>()
        .selectFrom(`${LEDGER_SCHEMA}.engine_migrations`)
        .select((eb) => arrayAgg(eb.ref("name")).as("applied"))
        .executeTakeFirstOrThrow();
      const second = await prepareStorage({
        components: [engine],
        db,
        mode: reconcileModes.apply,
        scoping: guardingScoping
      });

      expect(first).toMatchObject({ ok: true, state: "codeAhead" });
      expect(applied).toStrictEqual([ENGINE_MIGRATION]);
      expect(second).toMatchObject({ ok: true, state: "current" });
    });
  });
});

describe("a start beside another one", () => {
  itWithDatabase("an older server starts when a newer one migrates first", async ({ database: { db } }) => {
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const newer = startThings({
      db,
      migrations: {
        "1_things": creating(THINGS_SCHEMA),
        "2_wait": {
          up: async () => {
            reached.resolve();
            await released.promise;
          }
        }
      }
    });

    await reached.promise;
    // It reads the ledger before the newer server commits, then waits for the migration lock.
    const older = startThings({ db, migrations: { "1_things": creating(THINGS_SCHEMA) } });

    await untilLockIsAwaited(db);
    released.resolve();

    expect(await Promise.all([newer, older])).toMatchObject([
      { ok: true, state: "codeAhead" },
      { ok: true, state: "databaseAhead" }
    ]);
  });

  itWithDatabase(
    "servers that start at once on an empty database all start, and each migration is applied once",
    async ({ database: { db } }) => {
      const runs: string[] = [];
      const migrations: Record<string, Migration> = {
        "1_things": {
          up: async (tx: Kysely<unknown>) => {
            runs.push("1_things");
            await tx.schema.createSchema(THINGS_SCHEMA).execute();
          }
        }
      };

      const results = await Promise.all(Array.from({ length: SERVERS }, () => startThings({ db, migrations })));

      expect(results.map((result) => result.ok)).toStrictEqual([true, true, true]);
      expect(runs).toStrictEqual(["1_things"]);
      expect(Object.fromEntries(await readLedgers({ db }))).toStrictEqual({ [THINGS_SCHEMA]: ["1_things"] });
    }
  );
});
