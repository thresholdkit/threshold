// The Migrator's ledger, a real `gen_random_uuid()` default and the catalog listing of ledger tables need Postgres; a mock proves none of them.
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Generated, type Kysely, sql } from "kysely";
import { type Migration } from "kysely/migration";
import { describe, expect, it } from "vite-plus/test";

import { arrayAgg } from "../expressions/arrayAgg";
import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { LEDGER_SCHEMA } from "./ledgers";
import { migrateTracks } from "./migrateTracks";
import { preflight } from "./preflight";

const SMOKE_SCHEMA = "smoke";
const WIDGETS_MIGRATION = "1796855800165_widgets";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const widgetsMigration: Migration = {
  up: async (db: Kysely<unknown>) => {
    await db.schema.createSchema(SMOKE_SCHEMA).execute();
    await db.schema
      .withSchema(SMOKE_SCHEMA)
      .createTable("widgets")
      .addColumn("id", "uuid", (column) => column.defaultTo(sql`gen_random_uuid()`))
      .addColumn("label", "text", (column) => column.notNull())
      .addPrimaryKeyConstraint("widgets_pkey", ["id"])
      .execute();
  }
};

const smokeTrack: ComponentDescriptor = {
  name: "smoke",
  provider: { getMigrations: async () => ({ [WIDGETS_MIGRATION]: widgetsMigration }) },
  schema: SMOKE_SCHEMA,
  tenancy: componentTenancies.instance
};

type SmokeTables = Record<`${typeof SMOKE_SCHEMA}.widgets`, { id: Generated<string>; label: string }>;
type LedgerTables = Record<`${typeof LEDGER_SCHEMA}.smoke_migrations`, { name: string }>;

describe("migrateTracks against Postgres", () => {
  it("migrates a throwaway track and fills a gen_random_uuid() default", async () => {
    await withTestDatabase(async ({ db }) => {
      const result = await migrateTracks({ db, tracks: [smokeTrack] });
      const widget = await db
        .withTables<SmokeTables>()
        .insertInto(`${SMOKE_SCHEMA}.widgets`)
        .values({ label: "first" })
        .returning("id")
        .executeTakeFirstOrThrow();
      const { applied } = await db
        .withTables<LedgerTables>()
        .selectFrom(`${LEDGER_SCHEMA}.smoke_migrations`)
        .select((eb) => arrayAgg(eb.ref("name")).as("applied"))
        .executeTakeFirstOrThrow();

      expect(result).toStrictEqual({ ok: true });
      expect(widget.id).toMatch(UUID_V4);
      expect(applied).toStrictEqual([WIDGETS_MIGRATION]);
    });
  });

  it("a second run is a no-op and preflight reports current", async () => {
    await withTestDatabase(async ({ db }) => {
      await migrateTracks({ db, tracks: [smokeTrack] });

      const second = await migrateTracks({ db, tracks: [smokeTrack] });
      const ledger = await db
        .withTables<LedgerTables>()
        .selectFrom(`${LEDGER_SCHEMA}.smoke_migrations`)
        .select("name")
        .execute();
      const report = await preflight({ components: [smokeTrack], db, policyTrack: null });

      expect(second).toStrictEqual({ ok: true });
      expect(ledger).toHaveLength(1);
      expect(report).toStrictEqual({
        ok: true,
        state: "current",
        tracks: [{ known: true, state: "current", track: "smoke" }]
      });
    });
  });

  it("preflight counts an empty policy ledger table as present", async () => {
    await withTestDatabase(async ({ db }) => {
      await db.schema.createSchema(LEDGER_SCHEMA).execute();
      await db.schema
        .withSchema(LEDGER_SCHEMA)
        .createTable("tenancy_alpha_migrations")
        .addColumn("name", "varchar(255)", (column) => column.notNull())
        .addColumn("timestamp", "varchar(255)", (column) => column.notNull())
        .addPrimaryKeyConstraint("tenancy_alpha_migrations_pkey", ["name"])
        .execute();

      const report = await preflight({ components: [], db, policyTrack: null });

      expect(report).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["tenancy_alpha"] });
    });
  });
});
