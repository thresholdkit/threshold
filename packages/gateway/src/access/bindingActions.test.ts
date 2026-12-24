import { type Nullable, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ScopeAccess } from "../authorization/rules";
import type { ActionContext } from "../composition/defineAction";
import type { ScopeChain } from "../structure/defineStructure";

import { isKeySubject, keyIdFrom, type Subject } from "../identity/subject";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineBindingActions } from "./bindingActions";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const ROLE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const BINDING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f03";
const CALLER_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f04";
const RECEIVER_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05";

const caller = `key:${CALLER_ID}` as const;
const receiver = `key:${RECEIVER_ID}` as const;
const instance = { kind: "instance" } as const;
const workspace = { id: WORKSPACE_ID, kind: "workspace" };
const board = { id: BOARD_ID, kind: "board" };
const atWorkspace = [workspace, instance] as const satisfies ScopeChain;
const atBoard = [board, workspace, instance] as const satisfies ScopeChain;
const atInstance = [instance] as const satisfies ScopeChain;
const STATEMENTS_BEFORE_ACCESS = 3;
const catalog = new Map([
  ["bindings:manage", ["instance", "workspace", "board"]],
  ["catalog:read", ["instance", "workspace", "board"]],
  ["keys:manage", ["instance", "workspace", "board"]],
  ["boards:archive", ["board"]]
]);
const actions = defineBindingActions({ catalog });

const holding = (...permissions: readonly string[]): ScopeAccess => ({
  isOwner: false,
  permissions: new Set(permissions)
});
const reader = holding("bindings:manage", "catalog:read");

// Null for a statement that matches no row.
type Rows = {
  binding?: object;
  inserted?: Nullable<object>;
  live?: readonly Subject[];
  role?: Nullable<object>;
};

const contextWith = ({
  access = reader,
  chain = atWorkspace,
  principal = caller,
  rows = {}
}: {
  access?: ScopeAccess;
  chain?: ScopeChain;
  principal?: Subject;
  rows?: Rows;
} = {}) => {
  const {
    binding,
    inserted = { id: BINDING_ID },
    live = [caller, receiver],
    role = { permissions: ["catalog:read"], scopeKind: chain[0].kind }
  } = rows;
  const some = (row: Nullable<object> | undefined) => ({ rows: row ? [row] : [] });
  // Each statement is told apart by how it starts.
  const { db, queries, transactions } = createTestDb(({ sql }) => {
    if (sql.startsWith('select coalesce(array_agg($1 || cast("id" as text))')) {
      return { rows: [{ live }] };
    }

    if (sql.startsWith(`with "locked" as`)) {
      return { rows: [{ lockedIds: live.flatMap((subject) => (isKeySubject(subject) ? [keyIdFrom(subject)] : [])) }] };
    }

    if (sql.startsWith(`select "roles"`) || sql.startsWith(`select "gateway"."roles"`)) {
      return some(role);
    }

    if (sql.startsWith("insert")) {
      return some(inserted);
    }

    return some(binding ?? (sql.startsWith("delete") ? { id: BINDING_ID } : undefined));
  });
  const accessRead = vi.fn<ActionContext["access"]>(async () => access);
  const instanceAccess = vi.fn<ActionContext["instanceAccess"]>(async () => access);
  const context: ActionContext = {
    access: accessRead,
    accessAt: async () => null,
    checkNewOwner: async () => ok(),
    db,
    instanceAccess,
    now: new Date(),
    principal,
    resolution: { chain, target: { kind: "instance" } },
    visibility: async () => ({ everything: true })
  };
  const statements = () => queries.map(({ sql }) => sql);

  return { accessRead, context, instanceAccess, queries, statements, transactions };
};

describe("bindings.grant", () => {
  const grant = actions["bindings.grant"];
  const input = { roleId: ROLE_ID, subject: receiver };

  it("locks both keys by id, reads the role of the chain and binds it at the target", async () => {
    const { context, instanceAccess, queries, transactions } = contextWith({ chain: atBoard });

    expect(await grant.run({ context, input })).toStrictEqual({ ok: true, output: { id: BINDING_ID } });
    // Both keys locked, then judged, then the role of the chain, then the binding at the target.
    expect(queries.map(({ parameters }) => parameters)).toStrictEqual([
      [[CALLER_ID, RECEIVER_ID], []],
      ["key:", [], [CALLER_ID, RECEIVER_ID]],
      [ROLE_ID, "board", BOARD_ID, "workspace", WORKSPACE_ID],
      [ROLE_ID, BOARD_ID, "board", receiver]
    ]);
    expect(instanceAccess).not.toHaveBeenCalled();
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("at the instance locks the instance owner before the keys, and reads the access again after both", async () => {
    const { accessRead, context, instanceAccess, queries } = contextWith({ chain: atInstance });
    const lockedWhenRead: number[] = [];
    instanceAccess.mockImplementation(async () => {
      lockedWhenRead.push(queries.length);

      return reader;
    });

    expect(await grant.run({ context, input })).toMatchObject({ ok: true });
    // The owner's row, the keys, and the judging of the keys.
    expect(lockedWhenRead).toStrictEqual([STATEMENTS_BEFORE_ACCESS]);
    expect(accessRead).not.toHaveBeenCalled();
    expect(queries[3]?.parameters).toStrictEqual([ROLE_ID]);
    expect(queries[4]?.parameters).toStrictEqual([ROLE_ID, null, "instance", receiver]);
  });

  it("goes by the access read after the locks at the instance, not the one the request began with", async () => {
    const { context, instanceAccess } = contextWith({ chain: atInstance });
    instanceAccess.mockResolvedValue(holding("catalog:read"));

    expect(await grant.run({ context, input })).toStrictEqual({ code: "forbidden", ok: false });
  });

  it.each([
    { code: "forbidden", rows: { live: [receiver] }, what: "the caller's key is no longer live" },
    { code: "subject_not_found", rows: { live: [caller] }, what: "the receiving key is not live" },
    { code: "role_not_found", rows: { role: null }, what: "no role of the chain has the id" },
    { code: "conflict", rows: { inserted: null }, what: "the binding exists" },
    {
      code: "kind_mismatch",
      rows: { role: { permissions: [], scopeKind: "board" } },
      what: "the role is of another kind"
    },
    {
      code: "escalation",
      rows: { role: { permissions: ["keys:manage"], scopeKind: "workspace" } },
      what: "the role holds more than the caller"
    }
  ])("answers $code when $what", async ({ code, rows }) => {
    const { context, transactions } = contextWith({ rows });

    expect(await grant.run({ context, input })).toStrictEqual({ code, ok: false });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("refuses an owner a permission it does not hold", async () => {
    const access = { ...reader, isOwner: true };
    const { context } = contextWith({
      access,
      rows: { role: { permissions: ["keys:manage"], scopeKind: "workspace" } }
    });

    expect(await grant.run({ context, input })).toStrictEqual({ code: "escalation", ok: false });
  });

  it("answers role_not_found when the role is deleted before the binding is stored", async () => {
    const { context } = contextWith();
    const { db } = createTestDb(({ sql }) => {
      if (sql.startsWith("insert")) {
        throw Object.assign(new Error("violates foreign key"), { constraint: "role_bindings_role_fk" });
      }

      return { rows: [{ permissions: [], scopeKind: "workspace" }] };
    });

    expect(
      await grant.run({ context: { ...context, db, principal: "user:1" }, input: { ...input, subject: "user:2" } })
    ).toStrictEqual({ code: "role_not_found", ok: false });
  });

  it("locks no key for a user giving a role to a user", async () => {
    const { context, statements } = contextWith({ principal: "user:1" });

    expect(await grant.run({ context, input: { ...input, subject: "user:2" } })).toMatchObject({ ok: true });
    expect(statements()).toHaveLength(2);
  });

  it.each([
    { ...input, subject: "key:abc" },
    { ...input, roleId: "viewer" },
    { ...input, scopeId: BOARD_ID },
    { ...input, scopeKind: "instance" }
  ])("answers invalid_input for %j", async (invalid) => {
    const { context, queries } = contextWith();

    expect(await grant.run({ context, input: invalid })).toStrictEqual({ code: "invalid_input", ok: false });
    expect(queries).toStrictEqual([]);
  });
});

describe("bindings.revoke", () => {
  const revoke = actions["bindings.revoke"];
  const input = { bindingId: BINDING_ID };
  const bound = (...permissions: readonly string[]) => ({ binding: { permissions } });

  it("reads the binding and then deletes it, both by its id and the target, in one transaction", async () => {
    const { context, queries, transactions } = contextWith({ rows: bound("catalog:read") });

    expect(await revoke.run({ context, input })).toStrictEqual({ ok: true, output: {} });
    expect(queries.map(({ parameters }) => parameters)).toStrictEqual([
      [BINDING_ID, "workspace", WORKSPACE_ID],
      [BINDING_ID, "workspace", WORKSPACE_ID]
    ]);
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("answers binding_not_found for a binding that is not at the target", async () => {
    const { context, queries } = contextWith();

    expect(await revoke.run({ context, input })).toStrictEqual({ code: "binding_not_found", ok: false });
    expect(queries).toHaveLength(1);
  });

  it.each([
    { access: reader, code: "escalation" },
    { access: holding("catalog:read", "keys:manage"), code: "forbidden" }
  ])("answers $code and keeps the binding", async ({ access, code }) => {
    const { context, queries } = contextWith({ access, rows: bound("keys:manage") });

    expect(await revoke.run({ context, input })).toStrictEqual({ code, ok: false });
    expect(queries).toHaveLength(1);
  });

  it.each([
    { chain: atWorkspace, output: { ok: true, output: {} } },
    { chain: atBoard, output: { code: "escalation", ok: false } }
  ])("counts a permission only at a kind it applies to: $output", async ({ chain, output }) => {
    const { context } = contextWith({ chain, rows: bound("catalog:read", "boards:archive") });

    expect(await revoke.run({ context, input })).toStrictEqual(output);
  });

  it("removes a role that holds a permission the code has dropped", async () => {
    const { context } = contextWith({ rows: bound("catalog:read", "gone:do") });

    expect(await revoke.run({ context, input })).toStrictEqual({ ok: true, output: {} });
  });
});
