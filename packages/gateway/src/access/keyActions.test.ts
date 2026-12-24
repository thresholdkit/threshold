import { type Nullable, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ScopeAccess } from "../authorization/rules";
import type { Visibility } from "../authorization/visibility";
import type { ActionContext } from "../composition/defineAction";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { ScopeChain, ScopeRef } from "../structure/defineStructure";

import { hashKey, isKey } from "../identity/keyFormat";
import { createKeySubject, type Subject } from "../identity/subject";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const ROLE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const BINDING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f03";
const CALLER_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f04";
const KEY_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05";
const OTHER_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f06";
const TOO_LONG = 101;
const SHOWN_CHARACTERS = 4;

const caller = `key:${CALLER_ID}` as const;
const instance = { kind: "instance" } as const;
const workspace = { id: WORKSPACE_ID, kind: "workspace" };
const board = { id: BOARD_ID, kind: "board" };
const atWorkspace = [workspace, instance] as const satisfies ScopeChain;
const atBoard = [board, workspace, instance] as const satisfies ScopeChain;
const atInstance = [instance] as const satisfies ScopeChain;
const catalog = new Map([
  ["bindings:manage", ["instance", "workspace", "board"]],
  ["catalog:read", ["instance", "workspace", "board"]],
  ["keys:manage", ["instance", "workspace", "board"]],
  ["boards:archive", ["board"]]
]);

const STATEMENTS_PER_CREATE = 5;
const STATEMENTS_PER_REPEATED_REVOKE = 3;
const holding = (...permissions: readonly string[]): ScopeAccess => ({
  isOwner: false,
  permissions: new Set(permissions)
});
const manager = holding("bindings:manage", "catalog:read", "keys:manage");
const bound = ({ permissions = ["catalog:read"], scope }: { permissions?: readonly string[]; scope: ScopeRef }) => ({
  permissions,
  scope
});

const ownedBy = vi.fn<OwnerReader["ownedBy"]>(async () => []);
const actions = defineKeyActions({ catalog, owners: { workspace: { ownedBy, ownerOf: async () => null } } });

type Rows = {
  bindings?: object[];
  keys?: object[];
  live?: readonly Subject[];
  // Whether the inserted expiry is still ahead on the database's clock.
  notExpired?: boolean;
  role?: Nullable<object>;
  // Empty when the update finds no live key.
  revoked?: object[];
  stored?: object[];
  instanceOwned?: object[];
};

const contextWith = ({
  access = manager,
  chain = atWorkspace,
  rows = {},
  scopes = {},
  visibility = { bound: [], everything: false, owned: async () => [] }
}: {
  access?: ScopeAccess;
  chain?: ScopeChain;
  rows?: Rows;
  // What the caller holds at another scope, by its id. A scope that is not listed does not resolve.
  scopes?: Record<string, ScopeAccess>;
  visibility?: Visibility;
} = {}) => {
  const {
    bindings = [],
    instanceOwned = [],
    keys = [],
    live = [caller],
    notExpired = true,
    revoked = [{ id: KEY_ID }],
    role = { permissions: ["catalog:read"], scopeKind: chain[0].kind },
    stored = [{ id: KEY_ID }]
  } = rows;
  const answers = [
    ['select coalesce(array_agg($1 || cast("id" as text))', [{ live }]],
    ['select "gateway"."roles"', role === null ? [] : [role]],
    ['insert into "gateway"."keys"', [{ id: KEY_ID, live: notExpired }]],
    ['insert into "gateway"."role_bindings"', [{ id: BINDING_ID }]],
    ['select "gateway"."keys"', keys],
    ["select json_strip_nulls", bindings],
    ["update", revoked],
    ['with "locked" as', [{ lockedIds: stored.map(() => KEY_ID) }]],
    ['select "id" from "gateway"."keys"', stored],
    ['select "subject" from "gateway"."instance_owner" where', instanceOwned]
  ] as const;
  const { db, queries, transactions } = createTestDb(({ sql }) => ({
    rows: [...(answers.find(([start]) => sql.startsWith(start))?.[1] ?? [])]
  }));
  const accessRead = vi.fn<ActionContext["access"]>(async () => access);
  const accessAt = vi.fn<ActionContext["accessAt"]>(async (scope) =>
    "id" in scope ? (scopes[scope.id] ?? null) : access
  );
  const context: ActionContext = {
    access: accessRead,
    accessAt,
    checkNewOwner: async () => ok(),
    db,
    instanceAccess: async () => access,
    now: new Date(),
    principal: caller,
    resolution: { chain, target: { kind: "instance" } },
    visibility: async () => visibility
  };

  return { accessAt, accessRead, context, queries, transactions };
};

describe("keys.create", () => {
  const create = actions["keys.create"];
  const input = { name: "deploy", roleId: ROLE_ID };

  it("stores the hash, binds the role at the target and answers the plaintext once", async () => {
    const { context, queries, transactions } = contextWith({ chain: atBoard });

    const result = await create.run({ context, input });
    const { key } = (result.ok ? result.output : {}) as { key: string };

    expect(result).toStrictEqual({ ok: true, output: { id: KEY_ID, key } });
    expect(isKey(key)).toBe(true);
    // Lock the caller's key, judge it, read the role, then write the key and its binding.
    expect(queries).toHaveLength(STATEMENTS_PER_CREATE);
    expect(queries[2]?.parameters).toStrictEqual([ROLE_ID, "board", BOARD_ID, "workspace", WORKSPACE_ID]);
    expect(queries[3]?.parameters).toStrictEqual([null, hashKey(key), key.slice(-SHOWN_CHARACTERS), "deploy"]);
    expect(queries[4]?.parameters).toStrictEqual([ROLE_ID, BOARD_ID, "board", `key:${KEY_ID}`]);
    expect(queries.flatMap(({ parameters }) => parameters)).not.toContain(key);
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("does not read the access before the transaction at the instance", async () => {
    const { accessRead, context } = contextWith({ chain: atInstance });

    expect(await create.run({ context, input })).toMatchObject({ ok: true });
    expect(accessRead).not.toHaveBeenCalled();
  });

  it("is a management action under keys:manage", () => {
    expect(create).toMatchObject({ class: "management", policy: { permission: "keys:manage" } });
  });

  it.each([
    { access: manager, code: "forbidden", rows: { live: [] }, what: "the caller's key is no longer live" },
    { access: holding("keys:manage", "catalog:read"), code: "forbidden", rows: {}, what: "it may not grant" },
    { access: manager, code: "role_not_found", rows: { role: null }, what: "no role of the chain has the id" },
    {
      access: manager,
      code: "kind_mismatch",
      rows: { role: { permissions: [], scopeKind: "board" } },
      what: "the role is of another kind"
    },
    {
      access: manager,
      code: "escalation",
      rows: { role: { permissions: ["boards:archive"], scopeKind: "workspace" } },
      what: "the role holds more than the caller"
    },
    { access: manager, code: "expiry_in_past", rows: { notExpired: false }, what: "the expiry has passed" }
  ])("answers $code and writes nothing when $what", async ({ access, code, rows }) => {
    const { context, transactions } = contextWith({ access, rows });

    expect(await create.run({ context, input })).toStrictEqual({ code, ok: false });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("answers role_not_found and rolls the key back when the role is deleted before the binding is stored", async () => {
    const { context } = contextWith();
    const { db, transactions } = createTestDb(({ sql }) => {
      if (sql.startsWith('insert into "gateway"."role_bindings"')) {
        throw Object.assign(new Error("violates foreign key"), { constraint: "role_bindings_role_fk" });
      }

      if (sql.startsWith('select coalesce(array_agg($1 || cast("id" as text))')) {
        return { rows: [{ live: [caller] }] };
      }

      return { rows: [{ id: KEY_ID, live: true, lockedIds: [KEY_ID], permissions: [], scopeKind: "workspace" }] };
    });

    expect(await create.run({ context: { ...context, db }, input })).toStrictEqual({
      code: "role_not_found",
      ok: false
    });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("stores an expiry cut to milliseconds, so it is never rounded into the year 10000", async () => {
    const { context, queries } = contextWith();

    await create.run({ context, input: { ...input, expiresAt: "9999-12-31T23:59:59.9999999Z" } });

    expect(queries[3]?.parameters).toContain("9999-12-31T23:59:59.999Z");
  });

  it.each([
    { ...input, name: "" },
    { ...input, name: " deploy" },
    { ...input, name: "d".repeat(TOO_LONG) },
    { ...input, roleId: "viewer" },
    { ...input, expiresAt: "tomorrow" },
    { ...input, expiresAt: "9999-12-31T23:00:00-12:00" },
    { ...input, expiresAt: "0000-01-01T00:00:00Z" },
    { ...input, scopeId: BOARD_ID }
  ])("answers invalid_input for %j", async (invalid) => {
    const { context, queries } = contextWith();

    expect(await create.run({ context, input: invalid })).toStrictEqual({ code: "invalid_input", ok: false });
    expect(queries).toStrictEqual([]);
  });
});

describe("keys.list", () => {
  const list = actions["keys.list"];

  it("asks for the keys of the target and answers their times as text", async () => {
    const createdAt = new Date("2026-01-02T03:04:05.000Z");
    const row = { createdAt, expiresAt: null, id: KEY_ID, lastFour: "abcd", name: "deploy", revokedAt: createdAt };
    const { context, queries } = contextWith({ rows: { keys: [row] } });

    expect(await list.run({ context, input: {} })).toStrictEqual({
      ok: true,
      output: {
        keys: [{ ...row, createdAt: createdAt.toISOString(), revokedAt: createdAt.toISOString() }]
      }
    });
    expect(queries.map(({ parameters }) => parameters)).toStrictEqual([["key:%", "workspace", WORKSPACE_ID]]);
  });

  it("is a read under keys:manage", () => {
    expect(list).toMatchObject({ class: "read", policy: { permission: "keys:manage" } });
  });
});

describe("keys.revoke", () => {
  const revoke = actions["keys.revoke"];
  const input = { keyId: KEY_ID };
  const notFound = { code: "key_not_found", ok: false };
  const forbidden = { code: "forbidden", ok: false };
  const revoked = { ok: true, output: {} };

  it("is an open security action", () => {
    expect(revoke).toMatchObject({ class: "security", policy: { list: true } });
  });

  it("revokes the caller's own key without asking what it may do, also written in capitals", async () => {
    const { accessRead, context, queries, transactions } = contextWith({ access: holding() });

    expect(await revoke.run({ context, input: { keyId: CALLER_ID.toUpperCase() } })).toStrictEqual(revoked);
    expect(accessRead).not.toHaveBeenCalled();
    expect(queries[0]?.parameters).toStrictEqual([CALLER_ID]);
    expect(queries[1]?.parameters).toStrictEqual([[caller]]);
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("reads the bindings of another key by the id as the database spells it", async () => {
    const { context, queries } = contextWith({ rows: { bindings: [bound({ scope: board })] } });

    await revoke.run({ context, input: { keyId: KEY_ID.toUpperCase() } });

    expect(queries[0]?.parameters).toStrictEqual([`key:${KEY_ID}`]);
  });

  it.each([
    { bindings: [], what: "a key that does not exist" },
    { bindings: [bound({ scope: board })], what: "a key bound elsewhere" }
  ])("answers key_not_found below the instance for $what", async ({ bindings }) => {
    const { context, queries } = contextWith({ rows: { bindings }, scopes: { [BOARD_ID]: manager } });

    expect(await revoke.run({ context, input })).toStrictEqual(notFound);
    expect(queries).toHaveLength(1);
  });

  it.each([{ chain: atWorkspace }, { chain: atInstance }])(
    "tells a caller without keys:manage nothing about a key: $chain.0.kind",
    async ({ chain }) => {
      const { context, queries } = contextWith({ access: holding("bindings:manage"), chain });

      expect(await revoke.run({ context, input })).toStrictEqual(forbidden);
      expect(queries).toStrictEqual([]);
    }
  );

  it("revokes a key without bindings at the instance only", async () => {
    expect(await revoke.run({ context: contextWith({ chain: atInstance }).context, input })).toStrictEqual(revoked);
    expect(await revoke.run({ context: contextWith().context, input })).toStrictEqual(notFound);
  });

  it("answers key_not_found at the instance for a key that does not exist", async () => {
    const { context } = contextWith({ chain: atInstance, rows: { revoked: [], stored: [] } });

    expect(await revoke.run({ context, input })).toStrictEqual(notFound);
  });

  it("checks every binding with the access at its scope, once per scope", async () => {
    const bindings = [bound({ scope: workspace }), bound({ scope: board }), bound({ scope: board })];
    const { accessAt, context } = contextWith({
      rows: { bindings },
      scopes: { [BOARD_ID]: manager, [WORKSPACE_ID]: manager }
    });

    expect(await revoke.run({ context, input })).toStrictEqual(revoked);
    expect(accessAt.mock.calls).toStrictEqual([[workspace], [board]]);
  });

  it.each([
    { code: "escalation", permissions: ["boards:archive"], there: manager, what: "a stronger role on a board" },
    {
      code: "forbidden",
      permissions: [],
      there: holding("catalog:read", "keys:manage"),
      what: "no bindings:manage there"
    },
    {
      code: "forbidden",
      permissions: [],
      there: holding("bindings:manage", "catalog:read"),
      what: "no keys:manage there"
    }
  ])("answers $code and keeps the key with $what", async ({ code, permissions, there }) => {
    const bindings = [bound({ scope: workspace }), bound({ permissions, scope: board })];
    const { context, queries } = contextWith({
      rows: { bindings },
      scopes: { [BOARD_ID]: there, [WORKSPACE_ID]: manager }
    });

    expect(await revoke.run({ context, input })).toStrictEqual({ code, ok: false });
    expect(queries).toHaveLength(1);
  });

  it("asks about one scope at a time, and stops at the first refusal", async () => {
    const other = { id: OTHER_ID, kind: "board" };
    const bindings = [bound({ scope: workspace }), bound({ scope: board }), bound({ scope: other })];
    const { accessAt, context } = contextWith({ rows: { bindings } });
    const open: string[] = [];
    const openAtOnce: number[] = [];
    accessAt.mockImplementation(async (scope) => {
      open.push(scope.kind);
      openAtOnce.push(open.length);
      await new Promise((resolve) => setImmediate(resolve));
      open.pop();

      return scope.kind === "workspace" ? manager : holding();
    });

    expect(await revoke.run({ context, input })).toStrictEqual(forbidden);
    expect(accessAt.mock.calls).toStrictEqual([[workspace], [board]]);
    expect(openAtOnce).toStrictEqual([1, 1]);
  });

  it("does not count a permission at a kind it does not apply to", async () => {
    const bindings = [bound({ permissions: ["boards:archive"], scope: workspace })];
    const { context } = contextWith({ rows: { bindings }, scopes: { [WORKSPACE_ID]: manager } });

    expect(await revoke.run({ context, input })).toStrictEqual(revoked);
  });

  it("refuses a key that is bound where no scope resolves any more", async () => {
    const bindings = [bound({ scope: workspace }), bound({ scope: board })];
    const { context } = contextWith({ rows: { bindings }, scopes: { [WORKSPACE_ID]: manager } });

    expect(await revoke.run({ context, input })).toStrictEqual(forbidden);
  });

  it("lets the instance owner revoke any key, without reading a binding or a scope", async () => {
    const { accessAt, context, queries } = contextWith({ access: holding(), visibility: { everything: true } });

    expect(await revoke.run({ context, input })).toStrictEqual(revoked);
    expect(accessAt).not.toHaveBeenCalled();
    // The key's id and not its subject: nothing about its bindings is read first.
    expect(queries[0]?.parameters).toStrictEqual([KEY_ID]);
  });

  it("answers ok for a key that is already revoked, and asks nothing about ownership", async () => {
    ownedBy.mockClear();
    const { context, queries } = contextWith({ chain: atInstance, rows: { revoked: [] } });

    expect(await revoke.run({ context, input })).toStrictEqual(revoked);
    // The owner's lock, the revocation that finds nothing, and the look for the key.
    expect(queries).toHaveLength(STATEMENTS_PER_REPEATED_REVOKE);
    expect(ownedBy).not.toHaveBeenCalled();
  });

  it.each([
    { instanceOwned: [{ subject: createKeySubject(KEY_ID) }], owned: [], what: "the instance" },
    { instanceOwned: [], owned: [OTHER_ID], what: "a workspace" }
  ])("answers owner_key and rolls back for a key that owns $what", async ({ instanceOwned, owned }) => {
    const store = { ownedBy: async () => owned, ownerOf: async () => null };
    const revokeOwned = defineKeyActions({ catalog, owners: { workspace: store } })["keys.revoke"];
    const { context, transactions } = contextWith({ chain: atInstance, rows: { instanceOwned } });

    expect(await revokeOwned.run({ context, input })).toStrictEqual({ code: "owner_key", ok: false });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("lets a refused manager end the key's access at its own scope by removing the bindings there", async () => {
    const elsewhere = bound({ permissions: ["keys:manage"], scope: board });
    const bindings = [bound({ scope: workspace }), elsewhere];
    const { context } = contextWith({ rows: { bindings }, scopes: { [WORKSPACE_ID]: manager } });
    const { db } = createTestDb(({ sql }) => {
      if (sql.startsWith('delete from "gateway"."role_bindings"')) {
        bindings.shift();

        return { rows: [{ id: BINDING_ID }] };
      }

      return { rows: sql.startsWith("select json_strip_nulls") ? [...bindings] : [{ permissions: ["catalog:read"] }] };
    });
    const shared = { ...context, db };

    expect(await revoke.run({ context: shared, input })).toStrictEqual(forbidden);
    expect(
      await defineBindingActions({ catalog })["bindings.revoke"].run({
        context: shared,
        input: { bindingId: BINDING_ID }
      })
    ).toStrictEqual(revoked);
    expect(bindings).toStrictEqual([elsewhere]);
    expect(await revoke.run({ context: shared, input })).toStrictEqual(notFound);
  });
});
