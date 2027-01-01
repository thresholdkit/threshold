import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it, vi } from "vite-plus/test";

import { createIdlePool } from "../testing/idlePool.testUtils";
import { type ComponentDescriptor, componentTenancies, defineComponentDescriptor } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";

type MigratorProps = {
  db: unknown;
  migrationLockTableName: string;
  migrationTableName: string;
  migrationTableSchema: string;
  provider: unknown;
};

const migratorProps = vi.hoisted((): MigratorProps[] => []);

vi.mock("kysely/migration", () => ({
  Migrator: class {
    constructor(props: MigratorProps) {
      migratorProps.push(props);
    }
    migrateToLatest = async () => ({ error: undefined });
  }
}));

const pool = createIdlePool();
const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

const describeTrack = ({ name, tenancy }: Pick<ComponentDescriptor, "name" | "tenancy">) =>
  defineComponentDescriptor({
    name,
    provider: { getMigrations: async () => ({}) },
    schema: name,
    tenancy
  });

const engine = describeTrack({ name: "engine", tenancy: componentTenancies.scoped });
const gateway = describeTrack({ name: "gateway", tenancy: componentTenancies.instance });

describe("migrateTracks", () => {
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
});
