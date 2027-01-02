import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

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
import { createItWithDatabase, itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Generated, type Kysely } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { describe, expect } from "vite-plus/test";
import { z } from "zod";

import { createPermissions } from "../authorization/createPermissions";
import { accessPermissions } from "../authorization/permissions";
import { array } from "../identity/expressions/array";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { acceptedSubjects, refusedSubjects } from "../testing/subject.testUtils";
import { GATEWAY_SCHEMA } from "./gatewaySchema";
import { gatewayTables } from "./gatewayTables";
import { gatewayTrack } from "./gatewayTrack";

const PG_CATALOG = "pg_catalog";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const BASELINE_MIGRATION = "1797937704080_access-baseline";
const OWNER_SCOPE_MIGRATION = "1798019777379_role-owner-scope";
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
            const gateway = db.$extendTables<SeededTables>().withSchema(GATEWAY_SCHEMA);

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

const workspacePermissions = createPermissions("workspaces", ["create"]);
const workspacesTrack = createModuleTrack({
  kind: "workspace",
  name: "workspaces",
  permission: workspacePermissions.create
});

const prepare = ({ components, db }: Database & { components: ReadonlyList<ComponentDescriptor> }) =>
  prepareStorage({ components, db, mode: "apply", scoping: null });

const createItPrepared = (components: readonly ComponentDescriptor[]) =>
  createItWithDatabase(async ({ db }) => {
    expect(await prepare({ components, db })).toMatchObject({ ok: true });
  });

const itWithGateway = createItPrepared([gatewayTrack, workspacesTrack]);

const itWithGatewayTrack = createItPrepared([gatewayTrack]);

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

const readRowSecurity = async ({ db }: Database) =>
  db
    .withSchema(PG_CATALOG)
    .$extendTables<{
      pg_class: { relname: string; relnamespace: number; relrowsecurity: boolean };
      pg_namespace: { nspname: string; oid: number };
      pg_policies: { policyname: string; schemaname: string };
    }>()
    .selectNoFrom((eb) => [
      eb
        .selectFrom("pg_policies")
        .select((policies) => policies.cast<number>(policies.fn.countAll(), "integer").as("count"))
        .where("schemaname", "=", GATEWAY_SCHEMA)
        .$asScalar()
        .$notNull()
        .as("policies"),
      eb
        .selectFrom("pg_class")
        .innerJoin("pg_namespace", "pg_namespace.oid", "pg_class.relnamespace")
        .select((tables) => tables.cast<number>(tables.fn.countAll(), "integer").as("count"))
        .where("nspname", "=", GATEWAY_SCHEMA)
        .where("relrowsecurity", "=", true)
        .$asScalar()
        .$notNull()
        .as("protectedTables")
    ])
    .executeTakeFirstOrThrow();

const readRolesAndBindings = async ({ db }: Database) => ({
  bindings: await gatewayTables(db)
    .selectFrom("role_bindings")
    .select(["id", "role_id as roleId", "scope_id as scopeId", "scope_kind as scopeKind", "subject"])
    .orderBy("subject")
    .execute(),
  roles: await gatewayTables(db)
    .selectFrom("roles")
    .select(["id", "name", "predefined", "scope_kind as scopeKind"])
    .orderBy("name")
    .execute()
});

// The columns and constraints of the roles table, as Postgres states them.
const readRoleSchema = async ({ db }: Database) => {
  const catalogue = db.withSchema(PG_CATALOG).$extendTables<{
    pg_attribute: { attisdropped: boolean; attname: string; attnum: number; attrelid: number };
    pg_class: { oid: number; relname: string };
    pg_constraint: { conname: string; conrelid: number; oid: number };
  }>();
  const { columns } = await catalogue
    .selectNoFrom((eb) =>
      array(
        eb
          .selectFrom("pg_attribute")
          .innerJoin("pg_class", "pg_class.oid", "pg_attribute.attrelid")
          // A `name`, which an array of does not read as text.
          .select((attribute) => attribute.cast<string>("attname", "text").as("column"))
          .where("relname", "=", "roles")
          .where("attisdropped", "=", false)
          .where("attnum", ">", 0)
          .orderBy("attnum")
      ).as("columns")
    )
    .executeTakeFirstOrThrow();
  const constraints = await catalogue
    .selectFrom("pg_constraint")
    .innerJoin("pg_class", "pg_class.oid", "pg_constraint.conrelid")
    .select((eb) => ["conname", eb.fn<string>("pg_get_constraintdef", ["pg_constraint.oid"]).as("definition")])
    .where("relname", "=", "roles")
    .orderBy("conname")
    .execute();

  return { columns, constraints };
};

const readNames = async ({ db, table }: Database & { table: "permissions" | "scope_kinds" }) => {
  const { names } = await gatewayTables(db)
    .selectNoFrom((eb) =>
      // By code units, as `toSorted` orders what the code declares.
      array(
        eb
          .selectFrom(table)
          .select("name")
          .orderBy("name", (order) => order.collate("C"))
      ).as("names")
    )
    .executeTakeFirstOrThrow();

  return names;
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
  itWithGatewayTrack(
    "holds exactly the scope kinds and permissions the code declares",
    async ({ database: { db } }) => {
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual([INSTANCE_KIND]);
      expect(await readNames({ db, table: "permissions" })).toStrictEqual(Object.values(accessPermissions).toSorted());
    }
  );

  itWithGatewayTrack("seeds three roles at the instance", async ({ database: { db } }) => {
    const rows = await gatewayTables(db)
      .selectFrom("roles")
      .innerJoin("role_permissions", "role_permissions.role_id", "roles.id")
      .select(["name", "permission", "predefined", "scope_kind as scopeKind"])
      .orderBy("name")
      .orderBy("permission")
      .execute();
    const seeded = (name: string, permission: string) => ({
      name,
      permission,
      predefined: true,
      scopeKind: "instance"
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

  itWithDatabase("undoes its row security and protects the tables again", async ({ database: { db } }) => {
    const migrator = createMigrator({ db });
    await migrator.migrateToLatest();

    await migrator.migrateDown();

    expect(await readRowSecurity({ db })).toStrictEqual({ policies: 0, protectedTables: 0 });

    await migrator.migrateToLatest();

    expect(await readRowSecurity({ db })).toStrictEqual({ policies: 11, protectedTables: 7 });
  });

  itWithDatabase("down removes the schema, and up works again", async ({ database: { db } }) => {
    const migrator = createMigrator({ db });

    const applied = await migrator.migrateToLatest();
    const reversed = await migrator.migrateTo(NO_MIGRATIONS);
    const schemas = await db.introspection.getSchemas();
    const reapplied = await migrator.migrateToLatest();

    expect([applied.error, reversed.error, reapplied.error]).toStrictEqual([undefined, undefined, undefined]);
    expect(schemas.map(({ name }) => name)).not.toContain(GATEWAY_SCHEMA);
    expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance"]);
  });

  itWithGateway(
    "lets a module's track add a kind, a permission and a role in one migration",
    async ({ database: { db } }) => {
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance", "workspace"]);
      expect(await readNames({ db, table: "permissions" })).toContain("workspaces:create");
    }
  );

  itWithGateway.for([
    { constraint: "scope_kinds_pkey", kind: "workspace", permission: "other:create" },
    { constraint: "permissions_pkey", kind: "other", permission: "workspaces:create" }
  ])(
    "stops a second module that claims a taken name: $constraint",
    async ({ constraint, kind, permission }, { database: { db } }) => {
      const clashing = createModuleTrack({ kind, name: "clashing", permission });

      const prepared = await prepare({ components: [gatewayTrack, workspacesTrack, clashing], db });

      expect(prepared).toMatchObject({ cause: { constraint }, ok: false });
      expect(await readNames({ db, table: "scope_kinds" })).toStrictEqual(["instance", "workspace"]);
    }
  );

  itWithGateway("refuses a kind or a permission nobody has added", async ({ database: { db } }) => {
    const tables = gatewayTables(db);
    const roleId = await roleIdOf({ db, kind: "instance", name: "viewer" });

    expect(await refusedBy(tables.insertInto("roles").values({ name: "viewer", scope_kind: "workspcae" }))).toBe(
      "roles_scope_kind_fk"
    );
    expect(
      await refusedBy(tables.insertInto("role_permissions").values({ permission: "catalog:raed", role_id: roleId }))
    ).toBe("role_permissions_permission_fk");
  });

  itWithGateway(
    "refuses a binding whose kind is not the role's or whose scope id does not fit the kind",
    async ({ database: { db } }) => {
      const viewer = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const editor = await roleIdOf({ db, kind: "workspace", name: "editor" });
      const bind = (binding: { role_id: string; scope_id: Nullable<string>; scope_kind: string }) =>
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
    }
  );

  itWithGateway(
    "refuses the same instance binding twice, although its scope id is null",
    async ({ database: { db } }) => {
      const role_id = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const bind = () =>
        refusedBy(
          gatewayTables(db).insertInto("role_bindings").values({ role_id, scope_kind: "instance", subject: "user:1" })
        );

      expect([await bind(), await bind()]).toStrictEqual([null, "role_bindings_subject_role_id_scope_id_unique"]);
    }
  );

  itWithGateway(
    "refuses to delete a bound role and deletes an unbound one with its permissions",
    async ({ database: { db } }) => {
      const tables = gatewayTables(db);
      const viewer = await roleIdOf({ db, kind: "instance", name: "viewer" });
      const admin = await roleIdOf({ db, kind: "instance", name: "admin" });
      await tables
        .insertInto("role_bindings")
        .values({ role_id: viewer, scope_kind: "instance", subject: "user:1" })
        .execute();

      expect(await refusedBy(tables.deleteFrom("roles").where("id", "=", viewer))).toBe("role_bindings_role_fk");
      expect(await refusedBy(tables.deleteFrom("roles").where("id", "=", admin))).toBeNull();
      const granted = await tables
        .selectNoFrom((eb) =>
          array(eb.selectFrom("role_permissions").select("permission").where("role_id", "=", admin)).as("permissions")
        )
        .executeTakeFirstOrThrow();

      expect(granted).toStrictEqual({ permissions: [] });
    }
  );

  itWithGateway("holds one owner", async ({ database: { db } }) => {
    const own = (owner: { singleton?: boolean; subject: string }) =>
      refusedBy(gatewayTables(db).insertInto("instance_owner").values(owner));

    expect([
      await own({ singleton: false, subject: "user:1" }),
      await own({ subject: "user:1" }),
      await own({ subject: "user:2" })
    ]).toStrictEqual(["instance_owner_singleton_check", null, "instance_owner_pkey"]);
  });

  itWithGateway("accepts and refuses the same subjects as subjectSchema", async ({ database: { db } }) => {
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

  itWithGateway(
    "refuses a key hash that is not 32 bytes and a last_four that is not four characters",
    async ({ database: { db } }) => {
      const keyHash = Buffer.alloc(KEY_HASH_BYTES);
      const insert = (key: { key_hash: Buffer; last_four: Nullable<string> }) =>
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
    }
  );

  itWithDatabase("keeps roles and bindings through up, down and up again", async ({ database: { db } }) => {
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
    const owners = await gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("roles").select("owner_scope_id").distinct()).as("scopeIds"))
      .executeTakeFirstOrThrow();
    const reversed = await migrator.migrateTo(BASELINE_MIGRATION);
    const downgraded = await readRolesAndBindings({ db });
    const reapplied = await migrator.migrateToLatest();

    expect([baseline.error, applied.error, reversed.error, reapplied.error]).toStrictEqual(Array.from({ length: 4 }));
    expect(before.roles.map(({ name }) => name)).toStrictEqual(["admin", "migrator", "viewer"]);
    expect(before.bindings).toMatchObject([{ roleId: role_id, subject: "user:1" }]);
    expect([upgraded, downgraded, await readRolesAndBindings({ db })]).toStrictEqual([before, before, before]);
    expect(owners).toStrictEqual({ scopeIds: [null] });
  });

  // Cascading a removal would delete the roles that customers made.
  itWithGateway.for([
    {
      constraint: "role_permissions_permission_fk",
      name: workspacePermissions.create,
      table: "permissions",
      what: "a permission that a role holds"
    },
    {
      constraint: "roles_scope_kind_fk",
      name: "workspace",
      table: "scope_kinds",
      what: "a scope kind that a role applies at"
    },
    {
      constraint: "roles_owner_scope_kind_fk",
      name: "board",
      table: "scope_kinds",
      what: "a scope kind whose scope owns a role"
    }
  ] as const)("refuses to remove $what", async ({ constraint, name, table }, { database: { db } }) => {
    const tables = gatewayTables(db);
    await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
    await tables
      .insertInto("roles")
      .values({ name: "clerk", owner_scope_id: SCOPE_ID, owner_scope_kind: "board", scope_kind: "workspace" })
      .execute();

    expect(await refusedBy(tables.deleteFrom(table).where("name", "=", name))).toBe(constraint);
  });

  itWithGateway("refuses down while a role has an owner, and changes nothing", async ({ database: { db } }) => {
    const tables = gatewayTables(db);
    await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
    // Two scopes of different kinds that share an id: without the kind their roles would merge.
    await tables
      .insertInto("roles")
      .values([
        { name: "auditor", owner_scope_id: SCOPE_ID, owner_scope_kind: "board", scope_kind: "workspace" },
        { name: "clerk", owner_scope_id: SCOPE_ID, owner_scope_kind: "workspace", scope_kind: "workspace" }
      ])
      .execute();
    const before = await readRoleSchema({ db });

    const reversed = await createMigrator({ db }).migrateTo(BASELINE_MIGRATION);

    expect(reversed.error).toMatchObject({ constraint: "roles_owner_kind_unused_check" });
    expect(await readRoleSchema({ db })).toStrictEqual(before);
    // A refused downgrade leaves the tables protected.
    expect(await readRowSecurity({ db })).toStrictEqual({ policies: 11, protectedTables: 7 });
    const owned = await tables
      .selectNoFrom((eb) =>
        array(eb.selectFrom("roles").select("owner_scope_kind").where("owner_scope_id", "=", SCOPE_ID)).as("kinds")
      )
      .executeTakeFirstOrThrow();

    expect(owned.kinds).toHaveLength(2);
  });

  itWithDatabase("restores the columns and constraints of roles on the way down", async ({ database: { db } }) => {
    const migrator = createMigrator({ db });
    await migrator.migrateTo(OWNER_SCOPE_MIGRATION);
    const before = await readRoleSchema({ db });

    const applied = await migrator.migrateToLatest();
    const reversed = await migrator.migrateTo(OWNER_SCOPE_MIGRATION);

    expect([applied.error, reversed.error]).toStrictEqual([undefined, undefined]);
    expect(await readRoleSchema({ db })).toStrictEqual(before);
  });

  itWithDatabase("refuses to guess the kind of an owner stored without one", async ({ database: { db } }) => {
    const migrator = createMigrator({ db });
    await migrator.migrateTo(OWNER_SCOPE_MIGRATION);
    await gatewayTables(db).insertInto("scope_kinds").values({ name: "workspace" }).execute();
    await gatewayTables(db)
      .insertInto("roles")
      .values({ name: "auditor", owner_scope_id: SCOPE_ID, scope_kind: "workspace" })
      .execute();
    const before = await readRoleSchema({ db });

    const applied = await migrator.migrateToLatest();

    expect(applied.error).toMatchObject({ constraint: "roles_owner_scope_kind_owner_scope_id_check" });
    expect(await readRoleSchema({ db })).toStrictEqual(before);
  });

  itWithGateway(
    "holds a role name once in each scope, and once among the roles without an owner",
    async ({ database: { db } }) => {
      await gatewayTables(db).insertInto("scope_kinds").values({ name: "board" }).execute();
      const add = (owner: Nullable<{ owner_scope_id: string; owner_scope_kind: string }>) =>
        refusedBy(
          gatewayTables(db)
            .insertInto("roles")
            .values({ ...owner, name: "auditor", scope_kind: "workspace" })
        );
      const workspace = { owner_scope_id: SCOPE_ID, owner_scope_kind: "workspace" };
      const taken = "roles_owner_scope_kind_owner_scope_id_scope_kind_name_unique";

      expect([
        await add(workspace),
        await add({ ...workspace, owner_scope_id: OTHER_SCOPE_ID }),
        await add({ ...workspace, owner_scope_kind: "board" }),
        await add(null),
        await add(workspace),
        await add(null)
      ]).toStrictEqual([null, null, null, null, taken, taken]);
    }
  );

  itWithGateway.for([
    {
      constraint: "roles_owner_scope_id_check",
      owner: { owner_scope_id: SCOPE_ID, owner_scope_kind: "workspace" },
      scope_kind: "instance",
      what: "an owner for an instance role"
    },
    {
      constraint: "roles_owner_scope_kind_owner_scope_id_check",
      owner: { owner_scope_id: SCOPE_ID },
      scope_kind: "workspace",
      what: "an owner without its kind"
    },
    {
      constraint: "roles_owner_scope_kind_owner_scope_id_check",
      owner: { owner_scope_kind: "workspace" },
      scope_kind: "workspace",
      what: "a kind without an owner"
    },
    {
      constraint: "roles_owner_scope_kind_check",
      owner: { owner_scope_id: SCOPE_ID, owner_scope_kind: "instance" },
      scope_kind: "workspace",
      what: "the instance as an owner"
    },
    {
      constraint: "roles_owner_scope_kind_fk",
      owner: { owner_scope_id: SCOPE_ID, owner_scope_kind: "folder" },
      scope_kind: "workspace",
      what: "an owner of a kind nobody has added"
    }
  ])("refuses $what", async ({ constraint, owner, scope_kind }, { database: { db } }) => {
    const role = { ...owner, name: "auditor", scope_kind };

    expect(await refusedBy(gatewayTables(db).insertInto("roles").values(role))).toBe(constraint);
  });
});
