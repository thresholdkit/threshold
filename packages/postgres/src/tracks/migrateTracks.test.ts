import { Kysely, PostgresDialect } from "kysely";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createRecordingPool } from "../testing/recordingPool.testUtils";
import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";

type MigratorProps = {
  db: unknown;
  migrationLockTableName: string;
  migrationTableName: string;
  migrationTableSchema: string;
  provider: unknown;
};

const migratorProps = vi.hoisted((): MigratorProps[] => []);
const failingTable = vi.hoisted(() => ({ name: "" }));
const failure = new Error("boom");

vi.mock("kysely/migration", () => ({
  Migrator: class {
    constructor(props: MigratorProps) {
      migratorProps.push(props);
      this.failing = props.migrationTableName === failingTable.name;
    }
    failing: boolean;
    migrateToLatest = async () => (this.failing ? { error: failure } : { error: undefined });
  }
}));

const { pool } = createRecordingPool();
const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

const describeTrack = ({ name, tenancy }: Pick<ComponentDescriptor, "name" | "tenancy">): ComponentDescriptor => ({
  name,
  provider: { getMigrations: async () => ({}) },
  schema: name,
  tenancy
});

const engine = describeTrack({ name: "engine", tenancy: componentTenancies.scoped });
const gateway = describeTrack({ name: "gateway", tenancy: componentTenancies.instance });
const policy = describeTrack({ name: "tenancy_alpha", tenancy: componentTenancies.instance });

describe("migrateTracks", () => {
  beforeEach(() => {
    migratorProps.length = 0;
    failingTable.name = "";
  });

  it("migrates every track in order against its own ledger", async () => {
    const result = await migrateTracks({ db, tracks: [engine, gateway] });

    expect(result).toStrictEqual({ ok: true });
    expect(migratorProps.map(({ migrationTableName }) => migrationTableName)).toStrictEqual([
      "engine_migrations",
      "gateway_migrations"
    ]);
    expect(migratorProps.map(({ migrationLockTableName }) => migrationLockTableName)).toStrictEqual([
      "engine_migrations_lock",
      "gateway_migrations_lock"
    ]);
    expect(migratorProps.map(({ migrationTableSchema }) => migrationTableSchema)).toStrictEqual([
      "threshold_migrations",
      "threshold_migrations"
    ]);
  });

  it("passes the plain db and each descriptor's provider unchanged", async () => {
    await migrateTracks({ db, tracks: [engine, gateway] });

    expect(migratorProps[0]?.db).toBe(db);
    expect(migratorProps[0]?.provider).toBe(engine.provider);
    expect(migratorProps[1]?.db).toBe(db);
    expect(migratorProps[1]?.provider).toBe(gateway.provider);
  });

  it("stops at the first failing track and names it", async () => {
    failingTable.name = "gateway_migrations";

    const result = await migrateTracks({ db, tracks: [engine, gateway, policy] });

    expect(result).toStrictEqual({ cause: failure, code: "track_migration_failed", ok: false, track: "gateway" });
    expect(migratorProps).toHaveLength(2);
  });
});
