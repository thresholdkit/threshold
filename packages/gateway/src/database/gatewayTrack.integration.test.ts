// Only a server shows that Postgres accepts this DDL, what the constraints then refuse, that the seeded names are the
// ones the code declares, and that down reverses it without losing rows.
import {
  type ComponentDescriptor,
  componentTenancies,
  defineComponentDescriptor,
  LEDGER_SCHEMA,
  ledgerTableNames,
  prepareStorage
} from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Generated, type Kysely } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { accessPermissions } from "../authorization/permissions";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { acceptedSubjects, refusedSubjects } from "../testing/subject.testUtils";
import { gatewayTables } from "./gatewayTables";
import { gatewayTrack } from "./gatewayTrack";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const BASELINE_MIGRATION = "1797937704080_access-baseline";
const KEY_HASH_BYTES = 32;

const refusalSchema = z.object({ constraint: z.string().optional(), message: z.string() });

type Database = { db: Kysely<unknown> };

type SeededTables = {
  permissions: { name: string };
  role_permissions: { permission: string; role_id: string };
  roles: { id: Generated<string>; name: string; predefined: boolean; scope_kind: string };
  scope_kinds: { name: string };
};

// What a module's own track does: one migration adds its scope kind, its permission and a role that holds it.
const createModuleTrack = ({ kind, name, permission }: { kind: string; name: string; permission: string }) =>
  defineComponentDescriptor({
    name,
    provider: {
      getMigrations: async () => ({
        "1_seed": {
          up: async (db: Kysely<unknown>) => {
            const gateway = db.$extendTables<SeededTables>().withSchema("gateway");

            await gateway.insertInto("scope_kinds").values({ name: kind }).execute();
            await gateway.insertInto("permissions").values({ name: permission }).execute();
            const { id } = await gateway
              .insertInto("roles")
              .values({ name: "editor", predefined: true, scope_kind: kind })
              .onConflict((conflict) => conflict.doNothing())
              .returning("id")
              .executeTakeFirstOrThrow();
            await gateway.insertInto("role_permissions").values({ permission, role_id: id }).execute();
          }
        }
      })
    },
    schema: name,
    tenancy: componentTenancies.instance
  });

const workspacesTrack = createModuleTrack({ kind: "workspace", name: "workspaces", permission: "workspaces:create" });

const prepare = ({ components, db }: Database & { components: readonly ComponentDescriptor[] }) =>
  prepareStorage({ components, db, mode: "apply", scoping: null });

const withGateway = (work: (database: Database) => Promise<unknown>) =>
  withTestDatabase(async ({ db }) => {
    await prepare({ components: [gatewayTrack, workspacesTrack], db });
    await work({ db });
  });

const createMigrator = ({ db }: Database) => {
  const { lockTable, table } = ledgerTableNames(gatewayTrack.name);

  return new Migrator({
    db,
    migrationLockTableName: lockTable,
    migrationTableName: table,
    migrationTableSchema: LEDGER_SCHEMA,
    provider: gatewayTrack.provider
  });
};

const readRolesAndBindings = async ({ db }: Database) => ({
  bindings: await gatewayTables(db)
    .selectFrom("role_bindings")
    .select(["id", "role_id", "scope_id", "scope_kind", "subject"])
    .orderBy("subject")
    .execute(),
  roles: await gatewayTables(db)
    .selectFrom("roles")
    .select(["id", "name", "predefined", "scope_kind"])
    .orderBy("name")
    .execute()
});

const readNames = async ({ db, table }: Database & { table: "permissions" | "scope_kinds" }) => {
  const rows = await gatewayTables(db).selectFrom(table).select("name").execute();

  return rows.map(({ name }) => name).toSorted();
};

const roleIdOf = async ({ db, kind, name }: Database & { kind: string; name: string }) => {
  const { id } = await gatewayTables(db)
    .selectFrom("roles")
    .select("id")
    .where("name", "=", name)
    .where("scope_kind", "=", kind)
    .executeTakeFirstOrThrow();

  return id;
};

// The constraint that refused the statement, or null when the row was accepted.
const refusedBy = async (statement: { execute: () => Promise<unknown> }) => {
  try {
    await statement.execute();

    return null;
  } catch (error) {
    const { constraint, message } = refusalSchema.parse(error);

    return constraint ?? message;
  }
};

describe("gatewayTrack against Postgres", () => {
  it("migrates an empty database and then reports current", async () => {
    await withTestDatabase(async ({ db }) => {
      expect(await prepare({ components: [gatewayTrack], db })).toMatchObject({ ok: true, state: "codeAhead" });
      expect(await prepare({ components: [gatewayTrack], db })).toMatchObject({ ok: true, state: "current" });
    });
  });

  it("holds exactly the scope kinds and permissions the code declares", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ components: [gatewayTrack], db });

      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual([INSTANCE_KIND]);
      expect(await readNames({ db, table: "permissions" })).toStrictEqual(Object.values(accessPermissions).toSorted());
    });
  });

  it("seeds three roles at the instance", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ components: [gatewayTrack], db });

      const rows = await gatewayTables(db)
        .selectFrom("roles")
        .innerJoin("role_permissions", "role_permissions.role_id", "roles.id")
        .select(["name", "permission", "predefined", "scope_kind"])
        .orderBy("name")
        .orderBy("permission")
        .execute();
      const seeded = (name: string, permission: string) => ({
        name,
        permission,
        predefined: true,
        scope_kind: "instance"
      });

      expect(rows).toStrictEqual([
        seeded("admin", "bindings:manage"),
        seeded("admin", "catalog:migrate"),
        seeded("admin", "catalog:read"),
        seeded("admin", "keys:manage"),
        seeded("migrator", "catalog:migrate"),
        seeded("migrator", "catalog:read"),
        seeded("viewer", "catalog:read")
      ]);
    });
  });

  it("down removes the schema, and up works again", async () => {
    await withTestDatabase(async ({ db }) => {
      const migrator = createMigrator({ db });

      const applied = await migrator.migrateToLatest();
      const reversed = await migrator.migrateTo(NO_MIGRATIONS);
      const schemas = await db.introspection.getSchemas();
      const reapplied = await migrator.migrateToLatest();

      expect([applied.error, reversed.error, reapplied.error]).toStrictEqual([undefined, undefined, undefined]);
      expect(schemas.map(({ name }) => name)).not.toContain("gateway");
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance"]);
    });
  });

  it("lets a module's track add a kind, a permission and a role in one migration", async () => {
    await withGateway(async ({ db }) => {
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance", "workspace"]);
      expect(await readNames({ db, table: "permissions" })).toContain("workspaces:create");
    });
  });

  it.each([
    { constraint: "scope_kinds_pkey", kind: "workspace", permission: "other:create" },
    { constraint: "permissions_pkey", kind: "other", permission: "workspaces:create" }
  ])("stops a second module that claims a taken name: $constraint", async ({ constraint, kind, permission }) => {
    await withGateway(async ({ db }) => {
      const clashing = createModuleTrack({ kind, name: "clashing", permission });

      const prepared = await prepare({ components: [gatewayTrack, workspacesTrack, clashing], db });

      expect(prepared).toMatchObject({ cause: { constraint }, ok: false });
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance", "workspace"]);
    });
  });

  it("refuses a kind or a permission nobody has added", async () => {
    await withGateway(async ({ db }) => {
      const tables = gatewayTables(db);
      const roleId = await roleIdOf({ db, kind: "instance", name: "viewer" });

      expect(await refusedBy(tables.insertInto("roles").values({ name: "viewer", scope_kind: "workspcae" }))).toBe(
        "roles_scope_kind_fk"
      );
      expect(
        await refusedBy(tables.insertInto("role_permissions").values({ permission: "catalog:raed", role_id: roleId }))
      ).toBe("role_permissions_permission_fk");
    });
  });

  it("refuses a binding whose kind is not the role's or whose scope id does not fit the kind", async () => {
    await withGateway(async ({ db }) => {
      const viewer = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const editor = await roleIdOf({ db, kind: "workspace", name: "editor" });
      const bind = (binding: { role_id: string; scope_id: string | null; scope_kind: string }) =>
        refusedBy(
          gatewayTables(db)
            .insertInto("role_bindings")
            .values({ ...binding, subject: "user:1" })
        );

      expect(await bind({ role_id: viewer, scope_id: SCOPE_ID, scope_kind: "workspace" })).toBe(
        "role_bindings_role_fk"
      );
      expect(await bind({ role_id: viewer, scope_id: SCOPE_ID, scope_kind: "instance" })).toBe(
        "role_bindings_scope_id_check"
      );
      expect(await bind({ role_id: editor, scope_id: null, scope_kind: "workspace" })).toBe(
        "role_bindings_scope_id_check"
      );
      expect(await bind({ role_id: editor, scope_id: SCOPE_ID, scope_kind: "workspace" })).toBeNull();
    });
  });

  it("refuses the same instance binding twice, although its scope id is null", async () => {
    await withGateway(async ({ db }) => {
      const role_id = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const bind = () =>
        refusedBy(
          gatewayTables(db).insertInto("role_bindings").values({ role_id, scope_kind: "instance", subject: "user:1" })
        );

      expect([await bind(), await bind()]).toStrictEqual([null, "role_bindings_subject_role_id_scope_id_unique"]);
    });
  });

  it("refuses to delete a bound role and deletes an unbound one with its permissions", async () => {
    await withGateway(async ({ db }) => {
      const tables = gatewayTables(db);
      const viewer = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const admin = await roleIdOf({ db, kind: "instance", name: "admin" });
      await tables
        .insertInto("role_bindings")
        .values({ role_id: viewer, scope_kind: "instance", subject: "user:1" })
        .execute();

      expect(await refusedBy(tables.deleteFrom("roles").where("id", "=", viewer))).toBe("role_bindings_role_fk");
      expect(await refusedBy(tables.deleteFrom("roles").where("id", "=", admin))).toBeNull();
      expect(
        await tables.selectFrom("role_permissions").select("permission").where("role_id", "=", admin).execute()
      ).toStrictEqual([]);
    });
  });

  it("holds one owner", async () => {
    await withGateway(async ({ db }) => {
      const own = (owner: { singleton?: boolean; subject: string }) =>
        refusedBy(gatewayTables(db).insertInto("instance_owner").values(owner));

      expect([
        await own({ singleton: false, subject: "user:1" }),
        await own({ subject: "user:1" }),
        await own({ subject: "user:2" })
      ]).toStrictEqual(["instance_owner_singleton_check", null, "instance_owner_pkey"]);
    });
  });

  it("accepts and refuses the same subjects as subjectSchema", async () => {
    await withGateway(async ({ db }) => {
      const tables = gatewayTables(db);
      const role_id = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const isAccepted = async (subject: string) => {
        const bound = await refusedBy(
          tables.insertInto("role_bindings").values({ role_id, scope_kind: "instance", subject })
        );
        const owns = await refusedBy(tables.insertInto("instance_owner").values({ subject }));
        await tables.deleteFrom("instance_owner").execute();

        return [bound === null, owns === null];
      };

      for (const subject of acceptedSubjects) {
        expect(await isAccepted(subject), subject).toStrictEqual([true, true]);
      }

      for (const subject of refusedSubjects) {
        expect(await isAccepted(subject), subject).toStrictEqual([false, false]);
      }
    });
  });

  it("refuses a key hash that is not 32 bytes and a last_four that is not four characters", async () => {
    await withGateway(async ({ db }) => {
      const keyHash = Buffer.alloc(KEY_HASH_BYTES);
      const insert = (key: { key_hash: Buffer; last_four: string | null }) =>
        refusedBy(
          gatewayTables(db)
            .insertInto("keys")
            .values({ ...key, name: "deploy" })
        );

      expect([
        await insert({ key_hash: Buffer.alloc(0), last_four: null }),
        await insert({ key_hash: keyHash.subarray(1), last_four: null }),
        await insert({ key_hash: keyHash, last_four: "" }),
        await insert({ key_hash: keyHash, last_four: "abc" }),
        await insert({ key_hash: keyHash, last_four: null }),
        await insert({ key_hash: Buffer.alloc(KEY_HASH_BYTES, 1), last_four: "a-_9" })
      ]).toStrictEqual([
        "keys_key_hash_check",
        "keys_key_hash_check",
        "keys_last_four_check",
        "keys_last_four_check",
        null,
        null
      ]);
    });
  });

  it("keeps roles and bindings through up, down and up again", async () => {
    await withTestDatabase(async ({ db }) => {
      const migrator = createMigrator({ db });
      const baseline = await migrator.migrateTo(BASELINE_MIGRATION);
      const role_id = await roleIdOf({ db, kind: "instance", name: "viewer" });
      await gatewayTables(db)
        .insertInto("role_bindings")
        .values({ role_id, scope_kind: "instance", subject: "user:1" })
        .execute();
      const before = await readRolesAndBindings({ db });

      const applied = await migrator.migrateToLatest();
      const upgraded = await readRolesAndBindings({ db });
      const owners = await gatewayTables(db).selectFrom("roles").select("owner_scope_id").distinct().execute();
      const reversed = await migrator.migrateTo(BASELINE_MIGRATION);
      const downgraded = await readRolesAndBindings({ db });
      const reapplied = await migrator.migrateToLatest();

      expect([baseline.error, applied.error, reversed.error, reapplied.error]).toStrictEqual(Array.from({ length: 4 }));
      expect(before.roles.map(({ name }) => name)).toStrictEqual(["admin", "migrator", "viewer"]);
      expect(before.bindings).toMatchObject([{ role_id, subject: "user:1" }]);
      expect([upgraded, downgraded, await readRolesAndBindings({ db })]).toStrictEqual([before, before, before]);
      expect(owners).toStrictEqual([{ owner_scope_id: null }]);
    });
  });

  it("refuses down while a role has an owner, and changes nothing", async () => {
    await withGateway(async ({ db }) => {
      const tables = gatewayTables(db);
      await tables
        .insertInto("roles")
        .values({ name: "auditor", owner_scope_id: SCOPE_ID, scope_kind: "workspace" })
        .execute();

      const reversed = await createMigrator({ db }).migrateTo(BASELINE_MIGRATION);
      const { indexname } = await db
        .withSchema("pg_catalog")
        .$extendTables<{ pg_indexes: { indexname: string } }>()
        .selectFrom("pg_indexes")
        .select("indexname")
        .where("indexname", "=", "role_bindings_scope_id_idx")
        .executeTakeFirstOrThrow();

      expect(reversed.error).toMatchObject({ constraint: "roles_unowned_check" });
      expect(indexname).toBe("role_bindings_scope_id_idx");
      expect(
        await tables.selectFrom("roles").select("owner_scope_id").where("name", "=", "auditor").execute()
      ).toStrictEqual([{ owner_scope_id: SCOPE_ID }]);
    });
  });

  it("holds a role name once in each scope, and once among the roles without an owner", async () => {
    await withGateway(async ({ db }) => {
      const add = (owner_scope_id: string | null) =>
        refusedBy(
          gatewayTables(db).insertInto("roles").values({ name: "auditor", owner_scope_id, scope_kind: "workspace" })
        );

      expect([
        await add(SCOPE_ID),
        await add(OTHER_SCOPE_ID),
        await add(null),
        await add(SCOPE_ID),
        await add(null)
      ]).toStrictEqual([
        null,
        null,
        null,
        "roles_owner_scope_id_scope_kind_name_unique",
        "roles_owner_scope_id_scope_kind_name_unique"
      ]);
    });
  });

  it("refuses an owner for an instance role", async () => {
    await withGateway(async ({ db }) => {
      const role = { name: "auditor", owner_scope_id: SCOPE_ID, scope_kind: "instance" };

      expect(await refusedBy(gatewayTables(db).insertInto("roles").values(role))).toBe("roles_owner_scope_id_check");
    });
  });
});
