// Only a server shows that the unique constraint and the foreign key refuse, and that deleting a role waits for a grant
// that is under way.
import type { Kysely } from "kysely";

import { prepareStorage } from "@thresholdkit/postgres";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { ok } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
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
  catalog: new Map([["catalog:read", ["instance", "workspace"]]]),
  membershipKind: "workspace",
  scopeKinds: ["instance", "workspace"]
});

const contextFor = (db: Kysely<unknown>): ActionContext => ({
  access: async () => ({ isOwner: false, permissions: new Set(["catalog:read", "roles:manage"]) }),
  accessAt: async () => null,
  checkNewOwner: async () => ok(),
  db,
  instanceAccess: async () => ({ isOwner: false, permissions: new Set() }),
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

  itWithRole("neither deletes the role of a sibling workspace nor a missing one", async ({ database: { db } }) => {
    const { id: roleId } = await gatewayTables(db)
      .selectFrom("roles")
      .select("id")
      .where("name", "=", "auditor")
      .executeTakeFirstOrThrow();
    const fromSibling = {
      ...contextFor(db),
      resolution: { chain: atOtherWorkspace, target: { kind: "instance" } }
    } as const satisfies ActionContext;

    const deleted = await actions["roles.delete"].run({ context: fromSibling, input: { roleId } });
    const missing = await actions["roles.delete"].run({ context: fromSibling, input: { roleId: MISSING_ID } });
    const stillOwned = await gatewayTables(db)
      .selectFrom("roles")
      .select("owner_scope_id as ownerScopeId")
      .where("id", "=", roleId)
      .executeTakeFirst();

    expect(deleted).toStrictEqual({ code: "role_not_found", ok: false });
    expect(missing).toStrictEqual(deleted);
    expect(stillOwned).toStrictEqual({ ownerScopeId: WORKSPACE_ID });
  });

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
    await gatewayTables(grant)
      .insertInto("role_bindings")
      .values({ role_id: roleId, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: "user:1" })
      .execute();

    const deleted = await commitWhenBlocking({
      blocker: grant,
      db,
      statement: "delete from",
      work: () => actions["roles.delete"].run({ context: contextFor(db), input: { roleId } })
    });

    expect(deleted).toStrictEqual({ code: "role_in_use", ok: false });
  });
});
