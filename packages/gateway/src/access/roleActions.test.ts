import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { accessPermissions } from "../authorization/permissions";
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
  [accessPermissions.catalogRead, ["instance", "workspace", "board"]],
  [accessPermissions.keysManage, ["instance", "workspace", "board"]],
  [accessPermissions.rolesManage, ["instance", "workspace"]]
]);
const actions = defineRoleActions({
  catalog,
  membershipKind: "workspace",
  scopeKinds: ["instance", "workspace", "board"]
});

const contextWith = ({
  chain = atWorkspace,
  failure
}: {
  chain?: ScopeChain;
  failure?: Error;
} = {}) => {
  const { db, transactions } = createTestDb({ failure });
  const context: ActionContext = {
    access: async () => ({
      isOwner: false,
      permissions: new Set([accessPermissions.catalogRead, accessPermissions.rolesManage])
    }),
    accessAt: async () => null,
    checkNewOwner: async () => ok(),
    db,
    instanceAccess: async () => ({ isOwner: false, permissions: new Set() }),
    now: new Date(),
    principal: "key:k1",
    resolution: { chain, target: { kind: "instance" } },
    visibility: async () => ({ everything: true })
  };

  return { context, transactions };
};

const newRole = {
  name: "auditor",
  permissions: [accessPermissions.catalogRead, accessPermissions.catalogRead],
  scopeKind: "board"
};

describe("roles.create", () => {
  const { create } = actions;

  it.each([
    { chain: atWorkspace, scopeKind: "instance", what: "an instance role at a workspace" },
    { chain: [instance] as const, scopeKind: "workspace", what: "a workspace role at the instance" },
    { chain: atBoard, scopeKind: "board", what: "a board role at a board" },
    { chain: atWorkspace, scopeKind: "folder", what: "a kind the structure does not have" }
  ])("answers kind_mismatch for $what", async ({ chain, scopeKind }) => {
    const { context } = contextWith({ chain });

    expect(await create.run({ context, input: { ...newRole, scopeKind } })).toStrictEqual({
      code: "kind_mismatch",
      ok: false
    });
  });

  it.each([
    { code: "unknown_permission", permissions: ["catalog:raed"] },
    { code: "permission_not_applicable", permissions: [accessPermissions.rolesManage] },
    { code: "escalation", permissions: [accessPermissions.keysManage] }
  ])("answers $code", async ({ code, permissions }) => {
    const { context } = contextWith();

    expect(await create.run({ context, input: { ...newRole, permissions } })).toStrictEqual({ code, ok: false });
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
  const remove = actions.delete;

  it("rethrows a database error that is no refusal", async () => {
    const failure = Object.assign(new Error("The connection was lost."), { constraint: "other_fk" });
    const { context, transactions } = contextWith({ failure });

    await expect(remove.run({ context, input: { roleId: ROLE_ID } })).rejects.toBe(failure);
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("answers invalid_input for an id that is not a uuid", async () => {
    const { context } = contextWith();

    expect(await remove.run({ context, input: { roleId: "auditor" } })).toStrictEqual({
      code: "invalid_input",
      ok: false
    });
  });
});
