// Only a server shows that the unique constraint and the foreign key refuse, and that deleting a role waits for a grant
// that is under way.
import type { Kysely } from "kysely";

import { ok } from "@thresholdkit/utilities";
import { describe, expect, vi } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { accessPermissions } from "../authorization/permissions";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { commitWhenBlocking } from "./blockedSessions.testUtils";
import { createScopeRoles } from "./createScopeRoles";
import { defineRoleActions } from "./roleActions";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";

const atWorkspace = [{ id: WORKSPACE_ID, kind: "workspace" }, { kind: "instance" }] as const satisfies ScopeChain;
const atOtherWorkspace = [
  { id: OTHER_WORKSPACE_ID, kind: "workspace" },
  { kind: "instance" }
] as const satisfies ScopeChain;
const actions = defineRoleActions({
  catalog: new Map([[accessPermissions.catalogRead, ["instance", "workspace"]]]),
  membershipKind: "workspace",
  scopeKinds: ["instance", "workspace"]
});

const contextFor = (db: Kysely<unknown>): ActionContext => ({
  access: async () => ({
    isOwner: false,
    permissions: new Set([accessPermissions.catalogRead, accessPermissions.rolesManage])
  }),
  accessAt: async () => null,
  checkNewOwner: async () => ok(),
  db,
  instanceAccess: async () => ({ isOwner: false, permissions: new Set() }),
  now: new Date(),
  principal: "user:1",
  resolution: { chain: atWorkspace, target: { kind: "instance" } },
  visibility: async () => ({ everything: true })
});

const prepare = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  await gatewayTables(db)
    .insertInto("scope_kinds")
    .values([{ name: "board" }, { name: "workspace" }])
    .execute();
  await createRole({ db: server, kind: "workspace", name: "auditor" });
};

// A workspace role, owned by the scope of `kind` that has the workspace's id.
const createRole = ({ db, kind, name }: { db: Kysely<unknown>; kind: string; name: string }) =>
  db.transaction().execute(async (tx) => {
    const roles = [{ name, permissions: [accessPermissions.catalogRead], scopeKind: "workspace" }];

    await createScopeRoles({ roles, scope: { id: WORKSPACE_ID, kind }, tx });
  });

const itWithRole = createItWithServer(({ database, server }) => prepare({ db: database.db, server: server.db }));

describe("role actions against Postgres", () => {
  itWithRole(
    "neither lists nor deletes the role of a scope of another kind with the same id",
    async ({ database: { db }, server: { db: server } }) => {
      await createRole({ db: server, kind: "board", name: "moderator" });
      const { id: roleId } = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "moderator")
        .executeTakeFirstOrThrow();

      const listed = await actions.list.run({ context: contextFor(server), input: {} });
      const deleted = await actions.delete.run({ context: contextFor(server), input: { roleId } });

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

  itWithRole(
    "neither deletes the role of a sibling workspace nor a missing one",
    async ({ database: { db }, server: { db: server } }) => {
      const { id: roleId } = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "auditor")
        .executeTakeFirstOrThrow();
      const fromSibling = {
        ...contextFor(server),
        resolution: { chain: atOtherWorkspace, target: { kind: "instance" } }
      } as const satisfies ActionContext;

      const deleted = await actions.delete.run({ context: fromSibling, input: { roleId } });
      const missing = await actions.delete.run({ context: fromSibling, input: { roleId: MISSING_ID } });
      const stillOwned = await gatewayTables(db)
        .selectFrom("roles")
        .select("owner_scope_id as ownerScopeId")
        .where("id", "=", roleId)
        .executeTakeFirst();

      expect(deleted).toStrictEqual({ code: "role_not_found", ok: false });
      expect(missing).toStrictEqual(deleted);
      expect(stillOwned).toStrictEqual({ ownerScopeId: WORKSPACE_ID });
    }
  );

  itWithRole(
    "lists the roles of the chain, and instance roles only to a caller related to the instance",
    async ({ database: { db }, server: { db: server } }) => {
      const listedTo = async (
        visibility: Awaited<ReturnType<ActionContext["visibility"]>>,
        chain: ScopeChain = atWorkspace
      ) => {
        const context = {
          ...contextFor(server),
          resolution: { chain, target: { kind: "instance" } },
          visibility: async () => visibility
        } satisfies ActionContext;
        const listed = await actions.list.run({ context, input: {} });

        return listed.ok ? (listed.output as { roles: { name: string }[] }).roles.map(({ name }) => name) : [];
      };

      expect(await listedTo({ everything: true })).toStrictEqual(["admin", "migrator", "viewer", "auditor"]);
      const owned = vi.fn(async () => []);
      const boundAt = (...bound: ScopeChain[number][]) => ({ bound, everything: false, owned }) as const;

      expect(await listedTo(boundAt(atWorkspace[0]))).toStrictEqual(["auditor"]);
      expect(await listedTo(boundAt({ kind: "instance" }))).toStrictEqual(["admin", "migrator", "viewer", "auditor"]);
      // A list needs no owner store.
      expect(owned).not.toHaveBeenCalled();
      expect(await listedTo({ everything: true }, [{ kind: "instance" }])).toStrictEqual([
        "admin",
        "migrator",
        "viewer"
      ]);

      // A role of the board that the target is in belongs to the chain, and one of a kind that the structure has dropped
      // is not listed.
      await createRole({ db: server, kind: "board", name: "moderator" });
      await gatewayTables(db).insertInto("roles").values({ name: "dropped", scope_kind: "board" }).execute();
      const atBoard = [{ id: WORKSPACE_ID, kind: "board" }, ...atWorkspace] as const satisfies ScopeChain;

      expect(await listedTo(boundAt(atWorkspace[0]), atBoard)).toStrictEqual(["auditor", "moderator"]);
    }
  );

  itWithRole(
    "deletes a role of the target, and no role of another",
    async ({ database: { db }, server: { db: server } }) => {
      const roleId = async (name: string) => {
        const role = await gatewayTables(db)
          .selectFrom("roles")
          .select("id")
          .where("name", "=", name)
          .executeTakeFirst();

        return role?.id ?? "";
      };
      const remove = async ({ chain, name }: { chain: ScopeChain; name: string }) =>
        actions.delete.run({
          context: { ...contextFor(server), resolution: { chain, target: { kind: "instance" } } },
          input: { roleId: await roleId(name) }
        });
      const atInstance = [{ kind: "instance" }] as const;
      const notFound = { code: "role_not_found", ok: false };
      const deleted = { ok: true, output: {} };

      expect(await remove({ chain: atInstance, name: "auditor" })).toStrictEqual(notFound);
      expect(await remove({ chain: atWorkspace, name: "viewer" })).toStrictEqual(notFound);
      expect(await remove({ chain: atWorkspace, name: "auditor" })).toStrictEqual(deleted);
      expect(await remove({ chain: atInstance, name: "viewer" })).toStrictEqual(deleted);
    }
  );

  itWithRole("creates a role of the target with its permissions, and lists it", async ({ server: { db: server } }) => {
    const input = { name: "clerk", permissions: [accessPermissions.catalogRead], scopeKind: "workspace" };
    // A permission named twice is stored once.
    const twice = { ...input, permissions: [accessPermissions.catalogRead, accessPermissions.catalogRead] };

    expect(await actions.create.run({ context: contextFor(server), input: twice })).toMatchObject({
      ok: true
    });
    expect(await actions.list.run({ context: contextFor(server), input: {} })).toMatchObject({
      output: {
        roles: expect.arrayContaining([
          expect.objectContaining({
            ...input,
            ownerScope: { id: WORKSPACE_ID, kind: "workspace" },
            permissions: ["catalog:read"]
          })
        ])
      }
    });
  });

  itWithRole("creates a role without permissions, which only makes a member", async ({ server: { db: server } }) => {
    const input = { name: "member", permissions: [], scopeKind: "workspace" };

    expect(await actions.create.run({ context: contextFor(server), input })).toMatchObject({ ok: true });
    expect(await actions.list.run({ context: contextFor(server), input: {} })).toMatchObject({
      output: { roles: expect.arrayContaining([expect.objectContaining({ name: "member", permissions: [] })]) }
    });
  });

  itWithRole("lets two workspaces use the same role name", async ({ server: { db: server } }) => {
    const input = { name: "editor", permissions: [], scopeKind: "workspace" };
    const atSibling = {
      ...contextFor(server),
      resolution: { chain: atOtherWorkspace, target: { kind: "instance" } }
    } as const satisfies ActionContext;

    expect(await actions.create.run({ context: contextFor(server), input })).toMatchObject({ ok: true });
    expect(await actions.create.run({ context: atSibling, input })).toMatchObject({ ok: true });
  });

  itWithRole("creates roles without an owner at the instance", async ({ server: { db: server } }) => {
    const context = {
      ...contextFor(server),
      resolution: { chain: [{ kind: "instance" }], target: { kind: "instance" } }
    } as const satisfies ActionContext;
    // Where the instance is the membership kind, the roles of every kind are made at it.
    const atMembership = defineRoleActions({
      catalog: new Map([[accessPermissions.catalogRead, ["instance", "workspace"]]]),
      membershipKind: "instance",
      scopeKinds: ["instance", "workspace"]
    });
    const permissions = [accessPermissions.catalogRead];

    await actions.create.run({ context, input: { name: "clerk", permissions, scopeKind: "instance" } });
    await atMembership.create.run({ context, input: { name: "porter", permissions, scopeKind: "workspace" } });

    expect(await actions.list.run({ context, input: {} })).toMatchObject({
      output: {
        roles: expect.arrayContaining([
          expect.objectContaining({ name: "clerk", ownerScope: null, scopeKind: "instance" }),
          expect.objectContaining({ name: "porter", ownerScope: null, scopeKind: "workspace" })
        ])
      }
    });
  });

  itWithRole("answers conflict for a name the scope already has", async ({ server: { db: server } }) => {
    const input = { name: "auditor", permissions: [accessPermissions.catalogRead], scopeKind: "workspace" };

    expect(await actions.create.run({ context: contextFor(server), input })).toStrictEqual({
      code: "conflict",
      ok: false
    });
  });

  itWithRole(
    "answers role_in_use when a grant commits while the delete waits for it",
    async ({ database: { db }, server: { db: server } }) => {
      const { id: roleId } = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("owner_scope_id", "=", WORKSPACE_ID)
        .executeTakeFirstOrThrow();
      const grant = await db.startTransaction().execute();
      await gatewayTables(grant)
        .insertInto("role_bindings")
        .values({ role_id: roleId, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: "user:1" })
        .execute();

      const deleted = await commitWhenBlocking({
        blocker: grant,
        db,
        statement: "delete from",
        work: () => actions.delete.run({ context: contextFor(server), input: { roleId } })
      });

      expect(deleted).toStrictEqual({ code: "role_in_use", ok: false });
    }
  );
});
