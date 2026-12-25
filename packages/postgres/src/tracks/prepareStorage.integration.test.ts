// Kysely's Migrator adds its own schema plugin to its ledger queries; only a real run proves the policy's wrapper never touches the ledger tables.
import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import {
  type Kysely,
  type KyselyPlugin,
  type OperationNode,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type RootOperationNode,
  type TableNode,
  type UnknownRow,
  OperationNodeTransformer,
  sql
} from "kysely";
import { type Migration, type MigrationProvider } from "kysely/migration";
import { describe, expect, it } from "vite-plus/test";

import { arrayAgg } from "../expressions/arrayAgg";
import { reconcileModes, type TrackScoping } from "../tenants/storageHooks";
import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { LEDGER_SCHEMA } from "./ledgers";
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

const engine: ComponentDescriptor = {
  name: "engine",
  provider: { getMigrations: async () => ({ [ENGINE_MIGRATION]: engineMigration }) },
  schema: ENGINE_SCHEMA,
  tenancy: componentTenancies.scoped
};

const policyTrack: ComponentDescriptor = {
  name: POLICY_SCHEMA,
  provider: {
    getMigrations: async () => ({
      [POLICY_MIGRATION]: { up: async (db: Kysely<unknown>) => db.schema.createSchema(POLICY_SCHEMA).execute() }
    })
  },
  schema: POLICY_SCHEMA,
  tenancy: componentTenancies.instance
};

const guardingScoping: TrackScoping = {
  track: policyTrack,
  wrapMigrations: (provider) => guardProvider({ provider })
};

type LedgerTables = Record<`${typeof LEDGER_SCHEMA}.engine_migrations`, { name: string }>;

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

const THINGS_SCHEMA = "things";

const createThings: Migration = {
  up: async (db: Kysely<unknown>) => db.schema.createSchema(THINGS_SCHEMA).execute()
};

const startThings = ({ db, migrations }: { db: Kysely<unknown>; migrations: Record<string, Migration> }) =>
  prepareStorage({
    components: [trackOf({ migrations, name: THINGS_SCHEMA })],
    db,
    mode: reconcileModes.apply,
    scoping: null
  });

describe("a start beside another one", () => {
  itWithDatabase("an older server starts when a newer one migrates first", async ({ database: { db } }) => {
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const newer = startThings({
      db,
      migrations: {
        "1_things": createThings,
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
    const older = startThings({ db, migrations: { "1_things": createThings } });

    await untilLockIsAwaited(db);
    released.resolve();

    expect(await Promise.all([newer, older])).toMatchObject([
      { ok: true, state: "codeAhead" },
      { ok: true, state: "databaseAhead" }
    ]);
  });

  itWithDatabase("a migration that fails refuses the start with its cause", async ({ database: { db } }) => {
    const result = await startThings({
      db,
      migrations: {
        "1_things": createThings,
        "2_divide": { up: async (tx: Kysely<unknown>) => sql`select 1 / 0`.execute(tx).then(() => undefined) }
      }
    });

    expect(result).toMatchObject({
      cause: { code: "22012" },
      code: "track_migration_failed",
      ok: false,
      tracks: [THINGS_SCHEMA]
    });
  });
});
