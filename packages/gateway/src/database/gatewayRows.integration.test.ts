import type { Nullable } from "@thresholdkit/utilities";

// Only a server shows what the gateway's policies let a login without ownership of the tables see and change, and that
// a start refuses a database whose policies differ.
import { LEDGER_SCHEMA, createPool, prepareStorage, storageRefusals } from "@thresholdkit/postgres";
import { Kysely, PostgresDialect, sql } from "kysely";
import { describe, expect } from "vite-plus/test";

import { accessPermissions } from "../authorization/permissions";
import { findCaller } from "../identity/callerReader";
import { array } from "../identity/expressions/array";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { lockInstance } from "../ownership/lockInstance";
import { isInstanceLevel } from "../ownership/lockOwnerRows";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { gatewayRows } from "./gatewayRows";
import { GATEWAY_SCHEMA } from "./gatewaySchema";
import { gatewayTables } from "./gatewayTables";
import { gatewayTrack } from "./gatewayTrack";
import { createItWithServer } from "./itWithServer.testUtils";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
// Postgres refuses a row that no policy lets the login write.
const REFUSED_WRITE = "42501";
// An empty setting does not read as an array, and one never set on the connection does not exist.
const UNNAMED_LIST = ["22P02", "42704"];

type Named = Parameters<typeof gatewayRows.withNamed>[0]["named"];

// Two of everything, one of each per workspace, and a binding, a role and an owner at the instance.
const prepare = async (db: Kysely<unknown>) => {
  const tables = gatewayTables(db);
  const insertKey = async (name: string) => {
    const { keyHash, plaintext } = createKey();
    const { id } = await tables
      .insertInto("keys")
      .values({ key_hash: keyHash, name })
      .returning("id")
      .executeTakeFirstOrThrow();

    return { id, keyHash, plaintext, subject: createKeySubject(id) };
  };
  const first = await insertKey("first");
  const second = await insertKey("second");
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const insertRole = async ({ name, ownerId }: { name: string; ownerId: Nullable<string> }) => {
    const { id } = await tables
      .insertInto("roles")
      .values({
        name,
        owner_scope_id: ownerId,
        owner_scope_kind: ownerId === null ? null : "workspace",
        scope_kind: "workspace"
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await tables
      .insertInto("role_permissions")
      .values({ permission: accessPermissions.catalogRead, role_id: id })
      .execute();

    return id;
  };
  const roles = {
    first: await insertRole({ name: "first", ownerId: WORKSPACE_ID }),
    second: await insertRole({ name: "second", ownerId: OTHER_WORKSPACE_ID }),
    shared: await insertRole({ name: "shared", ownerId: null })
  };
  const viewer = await tables.selectFrom("roles").select("id").where("name", "=", "viewer").executeTakeFirstOrThrow();
  await tables
    .insertInto("role_bindings")
    .values([
      { role_id: roles.shared, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: first.subject },
      { role_id: roles.shared, scope_id: OTHER_WORKSPACE_ID, scope_kind: "workspace", subject: second.subject },
      { role_id: viewer.id, scope_id: null, scope_kind: "instance", subject: second.subject }
    ])
    .execute();
  await tables.insertInto("instance_owner").values({ subject: first.subject }).execute();

  return { first, roles, second, viewer: viewer.id };
};

type Fixtures = Awaited<ReturnType<typeof prepare>>;

const itWithRows = createItWithServer(({ database }) => prepare(database.db));

const asNamed = <Result>({
  db,
  named,
  run
}: {
  db: Kysely<unknown>;
  named: Named;
  run: (tx: Kysely<unknown>) => Promise<Result>;
}) => gatewayRows.withNamed({ db, named, run });

// One column of every row that a table shows without any condition, collected in order.
const reads = {
  instance_owner: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("instance_owner").select("subject").orderBy("subject")).as("values"))
      .executeTakeFirstOrThrow(),
  keys: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("keys").select("name").orderBy("name")).as("values"))
      .executeTakeFirstOrThrow(),
  permissions: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("permissions").select("name").orderBy("name")).as("values"))
      .executeTakeFirstOrThrow(),
  role_bindings: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) =>
        array(
          eb
            .selectFrom("role_bindings")
            .select((binding) =>
              binding.fn.coalesce(binding.cast<string>("scope_id", "text"), binding.val(INSTANCE_KIND)).as("scope")
            )
            .orderBy("scope")
        ).as("values")
      )
      .executeTakeFirstOrThrow(),
  role_permissions: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("role_permissions").select("role_id").orderBy("role_id")).as("values"))
      .executeTakeFirstOrThrow(),
  roles: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("roles").select("name").orderBy("name")).as("values"))
      .executeTakeFirstOrThrow(),
  scope_kinds: (db: Kysely<unknown>) =>
    gatewayTables(db)
      .selectNoFrom((eb) => array(eb.selectFrom("scope_kinds").select("name").orderBy("name")).as("values"))
      .executeTakeFirstOrThrow()
};

const cases: ReadonlyArray<{
  expected: (fixtures: Fixtures) => ReadonlyArray<string>;
  named: (fixtures: Fixtures) => Named;
  table: keyof typeof reads;
  what: string;
}> = [
  { expected: () => ["first"], named: ({ first }) => ({ key_ids: [first.id] }), table: "keys", what: "an id" },
  {
    expected: () => ["second"],
    named: ({ second }) => ({ key_hashes: [second.keyHash] }),
    table: "keys",
    what: "a hash"
  },
  {
    expected: () => [WORKSPACE_ID],
    named: ({ first }) => ({ binding_subjects: [first.subject] }),
    table: "role_bindings",
    what: "a subject"
  },
  {
    expected: () => [OTHER_WORKSPACE_ID],
    named: () => ({ binding_scopes: [OTHER_WORKSPACE_ID] }),
    table: "role_bindings",
    what: "a scope"
  },
  {
    expected: () => [INSTANCE_KIND],
    named: () => ({ binding_instance: true }),
    table: "role_bindings",
    what: "the instance"
  },
  {
    expected: ({ first }) => [first.subject],
    named: () => ({ owner_instance: true }),
    table: "instance_owner",
    what: "the instance"
  },
  {
    expected: () => [],
    named: ({ second }) => ({ owner_subjects: [second.subject] }),
    table: "instance_owner",
    what: "a subject that owns nothing"
  },
  { expected: () => ["second"], named: ({ roles }) => ({ role_ids: [roles.second] }), table: "roles", what: "an id" },
  { expected: () => ["first"], named: () => ({ role_owners: [WORKSPACE_ID] }), table: "roles", what: "an owner" },
  {
    expected: () => ["admin", "migrator", "shared", "viewer"],
    named: () => ({ shared_roles: true }),
    table: "roles",
    what: "no owner"
  },
  {
    expected: ({ roles }) => [roles.first],
    named: ({ roles }) => ({ granted_roles: [roles.first] }),
    table: "role_permissions",
    what: "a role"
  },
  // No policy opens these two to a server.
  { expected: () => [], named: ({ first }) => ({ key_ids: [first.id] }), table: "permissions", what: "a key" },
  { expected: () => [], named: ({ first }) => ({ key_ids: [first.id] }), table: "scope_kinds", what: "a key" }
];

type Write = (tx: Kysely<unknown>, fixtures: Fixtures) => Promise<unknown>;

// A binding of the second key to the shared role of a workspace, or to the instance's viewer role.
const insertBinding =
  (scopeId: Nullable<string>): Write =>
  (tx, { roles, second, viewer }) =>
    gatewayTables(tx)
      .insertInto("role_bindings")
      .values({
        role_id: scopeId === null ? viewer : roles.shared,
        scope_id: scopeId,
        scope_kind: scopeId === null ? INSTANCE_KIND : "workspace",
        subject: second.subject
      })
      .execute();

const insertRole =
  (ownerId: Nullable<string>): Write =>
  (tx) =>
    gatewayTables(tx)
      .insertInto("roles")
      .values({
        name: "intruder",
        owner_scope_id: ownerId,
        owner_scope_kind: ownerId === null ? null : "workspace",
        scope_kind: "workspace"
      })
      .execute();

// Writes that would give a caller more than the rows it named.
const refusedWrites: ReadonlyArray<{ named: (fixtures: Fixtures) => Named; what: string; write: Write }> = [
  {
    named: () => ({ binding_scopes: [WORKSPACE_ID] }),
    what: "a binding in another workspace",
    write: insertBinding(OTHER_WORKSPACE_ID)
  },
  {
    named: () => ({ binding_scopes: [WORKSPACE_ID] }),
    what: "a binding at the instance while a workspace is named",
    write: insertBinding(null)
  },
  {
    named: () => ({ binding_instance: true }),
    what: "a binding in a workspace while the instance is named",
    write: insertBinding(WORKSPACE_ID)
  },
  {
    named: () => ({ binding_scopes: [WORKSPACE_ID] }),
    what: "a binding moved to another workspace",
    write: (tx) => gatewayTables(tx).updateTable("role_bindings").set({ scope_id: OTHER_WORKSPACE_ID }).execute()
  },
  {
    named: () => ({ role_owners: [WORKSPACE_ID] }),
    what: "a role of another workspace",
    write: insertRole(OTHER_WORKSPACE_ID)
  },
  {
    named: () => ({ role_owners: [WORKSPACE_ID] }),
    what: "a role for every workspace while one is named",
    write: insertRole(null)
  },
  {
    named: () => ({ role_owners: [WORKSPACE_ID] }),
    what: "a role given to every workspace by an update",
    write: (tx) =>
      gatewayTables(tx).updateTable("roles").set({ owner_scope_id: null, owner_scope_kind: null }).execute()
  },
  {
    named: ({ roles }) => ({ granted_roles: [roles.first] }),
    what: "a permission for a role that is not named",
    write: (tx, { roles }) =>
      gatewayTables(tx)
        .insertInto("role_permissions")
        .values({ permission: accessPermissions.keysManage, role_id: roles.second })
        .execute()
  },
  {
    named: ({ second }) => ({ owner_subjects: [second.subject] }),
    what: "an instance owner named only by its subject",
    write: (tx, { second }) =>
      gatewayTables(tx).insertInto("instance_owner").values({ subject: second.subject }).execute()
  }
];

const protectedTables = ["instance_owner", "keys", "role_bindings", "role_permissions", "roles"] as const;

describe("the gateway's named rows against Postgres", () => {
  itWithRows.for(cases)(
    "shows of $table only the rows of $what",
    async ({ expected, named, table }, { prepared, server: { db } }) => {
      const shown = await asNamed({ db, named: named(prepared), run: reads[table] });

      expect(shown).toStrictEqual({ values: expected(prepared) });
    }
  );

  itWithRows.for(protectedTables)("fails a query of %s that names no row of it", async (table, { server: { db } }) => {
    const other: Named = table === "keys" ? { shared_roles: true } : { key_ids: [] };
    const refused = expect.objectContaining({ code: expect.toBeOneOf(UNNAMED_LIST) });

    await expect(reads[table](db)).rejects.toStrictEqual(refused);
    await expect(asNamed({ db, named: other, run: reads[table] })).rejects.toStrictEqual(refused);
  });

  itWithRows("changes and deletes only named rows", async ({ database, prepared, server: { db } }) => {
    const { first, roles, second } = prepared;

    await asNamed({
      db,
      named: { key_ids: [first.id] },
      run: (tx) => gatewayTables(tx).updateTable("keys").set({ name: "renamed" }).execute()
    });
    await asNamed({
      db,
      named: { binding_scopes: [WORKSPACE_ID] },
      run: (tx) => gatewayTables(tx).deleteFrom("role_bindings").execute()
    });
    await asNamed({
      db,
      named: { granted_roles: [roles.first] },
      run: (tx) => gatewayTables(tx).deleteFrom("role_permissions").execute()
    });
    await asNamed({
      db,
      named: { role_owners: [WORKSPACE_ID] },
      run: (tx) => gatewayTables(tx).deleteFrom("roles").execute()
    });
    // A list that only reads opens no row to a write.
    await asNamed({
      db,
      named: { owner_subjects: [first.subject] },
      run: (tx) => gatewayTables(tx).updateTable("instance_owner").set({ subject: second.subject }).execute()
    });
    await asNamed({
      db,
      named: { binding_subjects: [second.subject] },
      run: (tx) => gatewayTables(tx).deleteFrom("role_bindings").execute()
    });
    await asNamed({
      db,
      named: { role_ids: [roles.second] },
      run: (tx) => gatewayTables(tx).deleteFrom("roles").execute()
    });

    const owner = database.db;

    expect(await reads.keys(owner)).toStrictEqual({ values: ["renamed", "second"] });
    expect(await reads.role_bindings(owner)).toStrictEqual({ values: [OTHER_WORKSPACE_ID, INSTANCE_KIND] });
    // The seeded roles keep their permissions beside these.
    const { values: granted } = await reads.role_permissions(owner);
    expect(granted).not.toContain(roles.first);
    expect(granted).toStrictEqual(expect.arrayContaining([roles.second, roles.shared]));
    expect(await reads.roles(owner)).toStrictEqual({ values: ["admin", "migrator", "second", "shared", "viewer"] });
    expect(await reads.instance_owner(owner)).toStrictEqual({ values: [first.subject] });
  });

  itWithRows.for(refusedWrites)("refuses to write $what", async ({ named, write }, { prepared, server: { db } }) => {
    const written = asNamed({ db, named: named(prepared), run: (tx) => write(tx, prepared) });

    await expect(written).rejects.toMatchObject({ code: REFUSED_WRITE });
  });

  itWithRows(
    "shows the owner's row to nobody after it was locked and the caller looked up again",
    async ({ prepared: { first, second }, server }) => {
      const { database, host, password, port, user } = server.connection;
      const pool = createPool({
        connection: { database, host, port, ssl: false, user },
        limits: { connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, max: 1, maxLifetimeSeconds: 900 },
        password: async () => password
      });
      pool.on("error", () => undefined);
      const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
      const owning = { ownsInstance: true, subject: first.subject };
      const stranger = { ownsInstance: false, subject: second.subject };

      try {
        // One connection serves both keys in turn.
        expect(await findCaller({ db, key: first.plaintext })).toMatchObject(owning);
        expect(await findCaller({ db, key: second.plaintext })).toMatchObject(stranger);

        await db.transaction().execute(async (tx) => {
          await lockInstance({ tx });
          expect(await isInstanceLevel({ db: tx, subject: first.subject })).toBe(true);
          expect(await findCaller({ db: tx, key: second.plaintext })).toMatchObject(stranger);
          // As a lookup without its owner condition would read it.
          expect(await reads.instance_owner(tx)).toStrictEqual({ values: [] });
        });
      } finally {
        await db.destroy();
      }
    }
  );

  itWithRows(
    "finds the instance owner with its bindings inside a transaction, also right after lockInstance",
    async ({ prepared: { first, second }, server: { db } }) => {
      const owning = {
        boundRoles: [
          {
            ownerScope: null,
            permissions: ["catalog:read"],
            scope: { id: WORKSPACE_ID, kind: "workspace" }
          }
        ],
        ownsInstance: true,
        subject: first.subject
      };
      const stranger = { ownsInstance: false, subject: second.subject };

      await db.transaction().execute(async (tx) => {
        expect(await findCaller({ db: tx, key: first.plaintext })).toStrictEqual(owning);

        await lockInstance({ tx });

        expect(await findCaller({ db: tx, key: first.plaintext })).toStrictEqual(owning);
        expect(await findCaller({ db: tx, key: second.plaintext })).toMatchObject(stranger);
        expect(await findCaller({ db: tx, key: first.plaintext })).toStrictEqual(owning);
      });
    }
  );
});

describe("a start against the gateway's row security", () => {
  const check = (db: Kysely<unknown>) =>
    prepareStorage({ components: [gatewayTrack], db, mode: "check", scoping: null });

  itWithRows("passes with the server's login, which may only read the ledger", async ({ database, server }) => {
    const role = server.connection.user;
    await sql`grant usage on schema ${sql.id(LEDGER_SCHEMA)} to ${sql.id(role)}`.execute(database.db);
    await sql`grant select on all tables in schema ${sql.id(LEDGER_SCHEMA)} to ${sql.id(role)}`.execute(database.db);

    expect(await check(server.db)).toMatchObject({ ok: true, state: "current" });
  });

  const changes: ReadonlyArray<{ change: (db: Kysely<unknown>) => Promise<unknown>; what: string }> = [
    {
      change: (db) => sql`alter table ${sql.id(GATEWAY_SCHEMA, "permissions")} disable row level security`.execute(db),
      what: "security off"
    },
    {
      change: (db) => db.schema.withSchema(GATEWAY_SCHEMA).createTable("invitations").addColumn("id", "uuid").execute(),
      what: "a table that no list knows"
    }
  ];

  itWithRows.for(changes)("refuses $what", async ({ change }, { database: { db } }) => {
    expect(await check(db)).toMatchObject({ ok: true });

    await change(db);

    expect(await check(db)).toMatchObject({
      code: storageRefusals.rowSecurityMismatch,
      ok: false,
      tracks: [gatewayTrack.name]
    });
  });
});
