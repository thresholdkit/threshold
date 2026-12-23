// Only a server shows that the unique constraint and the foreign key refuse, and that deleting a role waits for a grant
// that is under way.
import type { Kysely } from "kysely";

import { prepareStorage } from "@thresholdkit/postgres";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect, vi } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createScopeRoles } from "./createScopeRoles";
import { defineRoleActions } from "./roleActions";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

const atWorkspace = [{ id: WORKSPACE_ID, kind: "workspace" }, { kind: "instance" }] as const satisfies ScopeChain;
const actions = defineRoleActions({
  catalog: new Map([["catalog:read", ["instance", "workspace"]]]),
  membershipKind: "workspace",
  scopeKinds: ["instance", "workspace"]
});

const contextFor = (db: Kysely<unknown>): ActionContext => ({
  access: async () => ({ isOwner: false, permissions: new Set(["catalog:read", "roles:manage"]) }),
  db,
  now: new Date(),
  principal: "user:1",
  resolution: { chain: atWorkspace, target: { kind: "instance" } },
  visibility: async () => ({ everything: true })
});

const prepare = async (db: Kysely<unknown>) => {
  expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
    ok: true
  });
  await gatewayTables(db)
    .insertInto("scope_kinds")
    .values([{ name: "board" }, { name: "workspace" }])
    .execute();
  await createRole({ db, kind: "workspace", name: "auditor" });
};

// A workspace role, owned by the scope of `kind` that has the workspace's id.
const createRole = ({ db, kind, name }: { db: Kysely<unknown>; kind: string; name: string }) =>
  db.transaction().execute(async (tx) => {
    const roles = [{ name, permissions: ["catalog:read"], scopeKind: "workspace" }];

    await createScopeRoles({ roles, scope: { id: WORKSPACE_ID, kind }, tx });
  });

// Sessions of this database whose delete of a role waits for `pid`.
const deletesBlockedBy = ({ db, pid }: { db: Kysely<unknown>; pid: number }) =>
  db
    .withSchema("pg_catalog")
    .$extendTables<{ pg_stat_activity: { datname: string; pid: number; query: string } }>()
    .selectFrom("pg_stat_activity")
    .select("pid")
    .where((eb) => eb("datname", "=", eb.fn<string>("current_database", [])))
    .where("query", "like", "delete from%")
    .where((eb) => eb(eb.val(pid), "=", eb.fn<number>("any", [eb.fn("pg_blocking_pids", ["pid"])])))
    .execute();

const itWithRole = createItWithDatabase(({ db }) => prepare(db));

describe("role actions against Postgres", () => {
  itWithRole(
    "neither lists nor deletes the role of a scope of another kind with the same id",
    async ({ database: { db } }) => {
      await createRole({ db, kind: "board", name: "moderator" });
      const { id: roleId } = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "moderator")
        .executeTakeFirstOrThrow();

      const listed = await actions["roles.list"].run({ context: contextFor(db), input: {} });
      const deleted = await actions["roles.delete"].run({ context: contextFor(db), input: { roleId } });

      expect(listed).toMatchObject({
        output: {
          roles: expect.not.arrayContaining([expect.objectContaining({ name: "moderator" })])
        }
      });
      expect(listed).toMatchObject({
        output: {
          roles: expect.arrayContaining([
            expect.objectContaining({ name: "auditor", ownerScope: { id: WORKSPACE_ID, kind: "workspace" } })
          ])
        }
      });
      expect(deleted).toStrictEqual({ code: "role_not_found", ok: false });
    }
  );

  itWithRole("lists instance roles only to a caller related to the instance", async ({ database: { db } }) => {
    const listedTo = async (visibility: Awaited<ReturnType<ActionContext["visibility"]>>) => {
      const context = { ...contextFor(db), visibility: async () => visibility };
      const listed = await actions["roles.list"].run({ context, input: {} });

      return listed.ok ? (listed.output as { roles: { name: string }[] }).roles.map(({ name }) => name) : [];
    };

    expect(await listedTo({ everything: true })).toStrictEqual(["admin", "migrator", "viewer", "auditor"]);
    expect(await listedTo({ bound: [atWorkspace[0]], everything: false, owned: async () => [] })).toStrictEqual([
      "auditor"
    ]);
  });

  itWithRole("deletes a role of the target, and no role of another", async ({ database: { db } }) => {
    const roleId = async (name: string) => {
      const role = await gatewayTables(db).selectFrom("roles").select("id").where("name", "=", name).executeTakeFirst();

      return role?.id ?? "";
    };
    const remove = async ({ chain, name }: { chain: ScopeChain; name: string }) =>
      actions["roles.delete"].run({
        context: { ...contextFor(db), resolution: { chain, target: { kind: "instance" } } },
        input: { roleId: await roleId(name) }
      });
    const atInstance = [{ kind: "instance" }] as const;
    const notFound = { code: "role_not_found", ok: false };
    const deleted = { ok: true, output: {} };

    expect(await remove({ chain: atInstance, name: "auditor" })).toStrictEqual(notFound);
    expect(await remove({ chain: atWorkspace, name: "viewer" })).toStrictEqual(notFound);
    expect(await remove({ chain: atWorkspace, name: "auditor" })).toStrictEqual(deleted);
    expect(await remove({ chain: atInstance, name: "viewer" })).toStrictEqual(deleted);
  });

  itWithRole("creates a role of the target with its permissions, and lists it", async ({ database: { db } }) => {
    const input = { name: "clerk", permissions: ["catalog:read"], scopeKind: "workspace" };

    expect(await actions["roles.create"].run({ context: contextFor(db), input })).toMatchObject({ ok: true });
    expect(await actions["roles.list"].run({ context: contextFor(db), input: {} })).toMatchObject({
      output: {
        roles: expect.arrayContaining([
          expect.objectContaining({ ...input, ownerScope: { id: WORKSPACE_ID, kind: "workspace" } })
        ])
      }
    });
  });

  itWithRole("answers conflict for a name the scope already has", async ({ database: { db } }) => {
    const input = { name: "auditor", permissions: ["catalog:read"], scopeKind: "workspace" };

    expect(await actions["roles.create"].run({ context: contextFor(db), input })).toStrictEqual({
      code: "conflict",
      ok: false
    });
  });

  itWithRole("answers role_in_use when a grant commits while the delete waits for it", async ({ database: { db } }) => {
    const { id: roleId } = await gatewayTables(db)
      .selectFrom("roles")
      .select("id")
      .where("owner_scope_id", "=", WORKSPACE_ID)
      .executeTakeFirstOrThrow();
    const grant = await db.startTransaction().execute();
    const { pid } = await grant
      .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid", []).as("pid"))
      .executeTakeFirstOrThrow();
    await gatewayTables(grant)
      .insertInto("role_bindings")
      .values({ role_id: roleId, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: "user:1" })
      .execute();

    const deleted = actions["roles.delete"].run({ context: contextFor(db), input: { roleId } });

    try {
      await vi.waitFor(async () => {
        expect(await deletesBlockedBy({ db, pid })).toHaveLength(1);
      });
      await grant.commit().execute();
    } finally {
      // Releases the delete, and waits for it, before the database is dropped. Its own failure is read below.
      if (!grant.isCommitted) {
        await grant.rollback().execute();
      }

      await Promise.allSettled([deleted]);
    }

    expect(await deleted).toStrictEqual({ code: "role_in_use", ok: false });
  });
});
