import { CreateTableNode } from "kysely";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingDb } from "../testing/dummyDb.testUtils";
import { engineTrack } from "./engineTrack";

const MIGRATIONS_FOLDER = new URL("migrations/", import.meta.url);
const MAXIMUM_IDENTIFIER_BYTES = 63;
const MIGRATION_COUNT = 5;
const TABLE_COUNT = 38;
const TYPESCRIPT_SUFFIX = /\.ts$/;
const CREATED_TABLE = /^create table "engine"\."(?<table>[^"]+)"/;
const QUOTED_IDENTIFIER = /"(?<identifier>[^"]+)"/g;
const TENANT_WORD = /tenant/i;

const expectedTables = [
  "catalog_version_deprecated_dimensions",
  "catalog_version_deprecated_values",
  "catalog_version_grants",
  "catalog_version_limits",
  "catalog_version_namespaces",
  "catalog_version_plans",
  "catalog_versions",
  "context_plans",
  "context_scheduled_changes",
  "dimension_values",
  "dimensions",
  "entities",
  "entitlements_tags",
  "entity_dimension_values",
  "entity_memberships",
  "grant_def_enum_values",
  "grant_def_revisions",
  "grant_defs",
  "grant_rule_conditions",
  "grant_rule_enum_selections",
  "grant_rule_values",
  "grant_rules",
  "individual_pool_caps",
  "limit_def_revisions",
  "limit_defs",
  "limit_individual_layers",
  "namespace_revision_dimensions",
  "namespace_revision_values",
  "namespace_revisions",
  "namespaces",
  "plan_def_revisions",
  "plan_defs",
  "plan_revision_grants",
  "plan_revision_limit_removals",
  "pool_conditions",
  "pool_layers",
  "pools",
  "revision_entitlements"
];

const runEveryUp = async () => {
  const recording = createRecordingDb();
  const migrations = await engineTrack.provider.getMigrations();

  for (const migration of Object.values(migrations)) {
    await migration.up(recording.db);
  }

  return recording;
};

describe("engineTrack", () => {
  it("registers every migration file under its file name", async () => {
    const files = readdirSync(MIGRATIONS_FOLDER).flatMap((file) =>
      file.endsWith(".ts") ? [file.replace(TYPESCRIPT_SUFFIX, "")] : []
    );

    const registered = Object.keys(await engineTrack.provider.getMigrations());

    expect(registered.toSorted()).toStrictEqual(files.toSorted());
    expect(registered).toHaveLength(MIGRATION_COUNT);
  });

  it("is a scoped track on the engine schema", () => {
    expect(engineTrack).toMatchObject({ name: "engine", schema: "engine", tenancy: "scoped" });
  });

  it("creates 38 tables, all in the engine schema", async () => {
    const { queries } = await runEveryUp();

    // The last migration drops and recreates two tables from the second, so a table can be created twice.
    const tables = new Set(queries.flatMap(({ sql }) => CREATED_TABLE.exec(sql)?.groups?.table ?? []));

    expect([...tables].toSorted()).toStrictEqual(expectedTables);
    expect(expectedTables).toHaveLength(TABLE_COUNT);
  });

  it("names every constraint at table level", async () => {
    const { nodes } = await runEveryUp();

    const created = nodes.filter((node) => CreateTableNode.is(node));
    const constraints = created.flatMap((node) => node.constraints ?? []);
    const columns = created.flatMap((node) => node.columns);

    expect(constraints.length).toBeGreaterThan(0);
    expect(constraints.filter(({ name }) => name === undefined)).toStrictEqual([]);
    expect(columns.filter(({ primaryKey, references, unique }) => primaryKey || unique || references)).toStrictEqual(
      []
    );
  });

  it("never names a tenant", async () => {
    const { queries } = await runEveryUp();

    expect(queries.filter(({ sql }) => TENANT_WORD.test(sql))).toStrictEqual([]);
  });

  it("keeps every identifier within 63 bytes", async () => {
    const { queries } = await runEveryUp();

    const identifiers = queries.flatMap(({ sql }) =>
      [...sql.matchAll(QUOTED_IDENTIFIER)].flatMap(({ groups }) => groups?.identifier ?? [])
    );
    const tooLong = identifiers.filter((name) => Buffer.byteLength(name) > MAXIMUM_IDENTIFIER_BYTES);

    expect(identifiers.length).toBeGreaterThan(0);
    expect(tooLong).toStrictEqual([]);
  });

  it("binds no parameters", async () => {
    const { queries } = await runEveryUp();

    expect(queries.filter(({ parameters }) => parameters.length > 0)).toStrictEqual([]);
  });
});
