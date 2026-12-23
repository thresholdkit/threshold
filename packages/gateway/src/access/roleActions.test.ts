import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";

import type { Visibility } from "../authorization/visibility";
import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { createTestDb } from "../testing/testDb.testUtils";
import { defineRoleActions } from "./roleActions";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const ROLE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const TOO_LONG = 65;

const instance = { kind: "instance" } as const;
const workspace = { id: WORKSPACE_ID, kind: "workspace" };
const board = { id: BOARD_ID, kind: "board" };
const atWorkspace = [workspace, instance] as const satisfies ScopeChain;
const atBoard = [board, workspace, instance] as const satisfies ScopeChain;
const catalog = new Map([
  ["catalog:read", ["instance", "workspace", "board"]],
  ["keys:manage", ["instance", "workspace", "board"]],
  ["roles:manage", ["instance", "workspace"]]
]);
const actions = defineRoleActions({
  catalog,
  membershipKind: "workspace",
  scopeKinds: ["instance", "workspace", "board"]
});

const contextWith = ({
  answer,
  chain = atWorkspace,
  isOwner = false,
  visibility = { bound: [], everything: false, owned: async () => [] }
}: {
  answer?: Parameters<typeof createTestDb>[0];
  chain?: ScopeChain;
  isOwner?: boolean;
  visibility?: Visibility;
} = {}) => {
  const { db, queries, transactions } = createTestDb(answer);
  const context: ActionContext = {
    access: async () => ({ isOwner, permissions: new Set(["catalog:read", "roles:manage"]) }),
    accessAt: async () => null,
    checkNewOwner: async () => ok(),
    db,
    instanceAccess: async () => ({ isOwner: false, permissions: new Set() }),
    now: new Date(),
    principal: "key:k1",
    resolution: { chain, target: { kind: "instance" } },
    visibility: async () => visibility
  };

  return { context, queries, transactions };
};

const newRole = { name: "auditor", permissions: ["catalog:read", "catalog:read"], scopeKind: "board" };

describe("roles.create", () => {
  const create = actions["roles.create"];

  it("inserts a role that the membership scope owns, with each permission once", async () => {
    const { context, queries, transactions } = contextWith({ answer: { rows: [{ id: ROLE_ID }] } });

    expect(await create.run({ context, input: newRole })).toStrictEqual({ ok: true, output: { id: ROLE_ID } });
    expect(queries.map(({ parameters }) => parameters)).toStrictEqual([
      ["auditor", WORKSPACE_ID, "workspace", "board"],
      ["catalog:read", ROLE_ID]
    ]);
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("inserts an instance role without an owner", async () => {
    const { context, queries } = contextWith({ answer: { rows: [{ id: ROLE_ID }] }, chain: [instance] });

    await create.run({ context, input: { ...newRole, scopeKind: "instance" } });

    expect(queries[0]?.parameters).toStrictEqual(["auditor", null, null, "instance"]);
  });

  it.each([
    { chain: atWorkspace, scopeKind: "instance", what: "an instance role at a workspace" },
    { chain: [instance] as const, scopeKind: "workspace", what: "a workspace role at the instance" },
    { chain: atBoard, scopeKind: "board", what: "a board role at a board" },
    { chain: atWorkspace, scopeKind: "folder", what: "a kind the structure does not have" }
  ])("answers kind_mismatch for $what", async ({ chain, scopeKind }) => {
    const { context, queries } = contextWith({ chain });

    expect(await create.run({ context, input: { ...newRole, scopeKind } })).toStrictEqual({
      code: "kind_mismatch",
      ok: false
    });
    expect(queries).toStrictEqual([]);
  });

  it.each([
    { code: "unknown_permission", permissions: ["catalog:raed"] },
    { code: "permission_not_applicable", permissions: ["roles:manage"] },
    { code: "escalation", permissions: ["keys:manage"] }
  ])("answers $code", async ({ code, permissions }) => {
    const { context, queries } = contextWith();

    expect(await create.run({ context, input: { ...newRole, permissions } })).toStrictEqual({ code, ok: false });
    expect(queries).toStrictEqual([]);
  });

  it("lets an owner give a permission it holds through ownership only", async () => {
    const { context } = contextWith({ answer: { rows: [{ id: ROLE_ID }] }, isOwner: true });

    expect(await create.run({ context, input: { ...newRole, permissions: ["keys:manage"] } })).toMatchObject({
      ok: true
    });
  });

  it("answers conflict for a taken name and rolls back", async () => {
    const { context, queries, transactions } = contextWith();

    expect(await create.run({ context, input: newRole })).toStrictEqual({ code: "conflict", ok: false });
    expect(queries).toHaveLength(1);
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("makes a role of an inner kind at the instance, without an owner, where the instance is the membership kind", async () => {
    const atInstanceOnly = defineRoleActions({
      catalog,
      membershipKind: "instance",
      scopeKinds: ["instance", "workspace", "board"]
    })["roles.create"];
    const { context, queries } = contextWith({ answer: { rows: [{ id: ROLE_ID }] }, chain: [instance] });

    expect(await atInstanceOnly.run({ context, input: newRole })).toMatchObject({ ok: true });
    expect(queries[0]?.parameters).toStrictEqual(["auditor", null, null, "board"]);
  });

  it.each([
    { ...newRole, name: "a\u0000b" },
    { ...newRole, name: "a".repeat(TOO_LONG) },
    { ...newRole, ownerScopeId: BOARD_ID }
  ])("answers invalid_input for %j", async (input) => {
    const { context } = contextWith();

    expect(await create.run({ context, input })).toStrictEqual({ code: "invalid_input", ok: false });
  });
});

describe("roles.delete", () => {
  const remove = actions["roles.delete"];
  const input = { roleId: ROLE_ID };

  it.each([
    { chain: atWorkspace, parameters: [ROLE_ID, "workspace", WORKSPACE_ID], whose: "the workspace's own role" },
    { chain: [instance] as const, parameters: [ROLE_ID], whose: "a role without an owner, at the instance" }
  ])("asks to delete only $whose", async ({ chain, parameters }) => {
    const { context, queries } = contextWith({ answer: { rows: [{ id: ROLE_ID }] }, chain });

    expect(await remove.run({ context, input })).toStrictEqual({ ok: true, output: {} });
    expect(queries.map((query) => query.parameters)).toStrictEqual([parameters]);
  });

  it("answers role_not_found when nothing was deleted", async () => {
    const { context } = contextWith();

    expect(await remove.run({ context, input })).toStrictEqual({ code: "role_not_found", ok: false });
  });

  it("answers role_in_use when a binding holds the role", async () => {
    const { context, transactions } = contextWith({
      answer: () => {
        throw Object.assign(new Error("violates foreign key"), { constraint: "role_bindings_role_fk" });
      }
    });

    expect(await remove.run({ context, input })).toStrictEqual({ code: "role_in_use", ok: false });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("rethrows any other database error", async () => {
    const { context } = contextWith({
      answer: () => {
        throw Object.assign(new Error("The connection was lost."), { constraint: "other_fk" });
      }
    });

    await expect(remove.run({ context, input })).rejects.toThrow("The connection was lost.");
  });

  it("answers invalid_input for an id that is not a uuid", async () => {
    const { context, queries } = contextWith();

    expect(await remove.run({ context, input: { roleId: "auditor" } })).toStrictEqual({
      code: "invalid_input",
      ok: false
    });
    expect(queries).toStrictEqual([]);
  });
});

describe("roles.list", () => {
  const list = actions["roles.list"];
  const kinds = ["instance", "workspace", "board"];
  const listed = async ({ chain = atBoard, visibility }: { chain?: ScopeChain; visibility: Visibility }) => {
    const { context, queries } = contextWith({ chain, visibility });

    expect(await list.run({ context, input: {} })).toStrictEqual({ ok: true, output: { roles: [] } });

    return queries.map(({ parameters }) => parameters);
  };
  const boundAt = (...bound: ScopeChain[number][]) => ({ bound, everything: false, owned: async () => [] }) as const;

  it.each([
    { visibility: { everything: true } as const, who: "the instance owner" },
    { visibility: boundAt(instance), who: "a caller bound at the instance" }
  ])("asks for $who for the instance roles and those of the whole chain", async ({ visibility }) => {
    expect(await listed({ visibility })).toStrictEqual([[...kinds, "board", BOARD_ID, "workspace", WORKSPACE_ID]]);
  });

  it.each([
    { visibility: boundAt(board), who: "the board only" },
    { visibility: boundAt(workspace), who: "the workspace" }
  ])("asks for a caller bound on $who without instance roles", async ({ visibility }) => {
    expect(await listed({ visibility })).toStrictEqual([
      [...kinds, "instance", "board", BOARD_ID, "workspace", WORKSPACE_ID]
    ]);
  });

  it("asks for no scope's own roles at the instance", async () => {
    expect(await listed({ chain: [instance], visibility: { everything: true } })).toStrictEqual([kinds]);
  });
});
