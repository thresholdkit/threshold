import { describe, expect, it } from "vite-plus/test";

import { checkGrant, checkNewRole, isAllowed } from "./rules";

const accessWith = (...permissions: readonly string[]) => ({ isOwner: false, permissions: new Set(permissions) });

const catalog = new Map([
  ["catalog:read", ["instance", "workspace"]],
  ["keys:manage", ["instance", "workspace"]],
  ["roles:manage", ["instance"]]
]);

describe("isAllowed", () => {
  it("checks a permission policy against what the caller holds", () => {
    const policy = { permission: "catalog:read" };

    expect(isAllowed({ access: accessWith("catalog:read"), policy })).toBe(true);
    expect(isAllowed({ access: accessWith("keys:manage"), policy })).toBe(false);
  });

  it("checks an owner policy against ownership, not permissions", () => {
    expect(isAllowed({ access: { isOwner: true, permissions: new Set() }, policy: { owner: true } })).toBe(true);
    expect(isAllowed({ access: accessWith("catalog:read"), policy: { owner: true } })).toBe(false);
  });

  it("admits every caller to a list", () => {
    expect(isAllowed({ access: accessWith(), policy: { list: true } })).toBe(true);
  });
});

describe("checkGrant", () => {
  const viewer = { permissions: ["catalog:read"], scopeKind: "workspace" };

  it("lets a holder of more grant a smaller role", () => {
    const access = accessWith("bindings:manage", "catalog:read", "keys:manage");

    expect(checkGrant({ access, role: viewer, targetKind: "workspace" })).toStrictEqual({ ok: true });
  });

  it.each([
    { access: accessWith("catalog:read"), code: "forbidden", targetKind: "workspace" },
    { access: accessWith("bindings:manage", "catalog:read"), code: "kind_mismatch", targetKind: "instance" },
    { access: accessWith("bindings:manage"), code: "escalation", targetKind: "workspace" }
  ])("answers $code", ({ access, code, targetKind }) => {
    expect(checkGrant({ access, role: viewer, targetKind })).toStrictEqual({ code, ok: false });
  });
});

describe("checkNewRole", () => {
  const access = accessWith("catalog:read", "roles:manage");

  it.each([{ permissions: ["catalog:read"] }, { permissions: [] }])("accepts $permissions", ({ permissions }) => {
    expect(checkNewRole({ access, catalog, role: { permissions, scopeKind: "workspace" } })).toStrictEqual({
      ok: true
    });
  });

  it("answers forbidden without roles:manage", () => {
    const role = { permissions: [], scopeKind: "workspace" };

    expect(checkNewRole({ access: accessWith("catalog:read"), catalog, role })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
  });

  it.each([
    { code: "unknown_permission", permissions: ["catalog:raed"] },
    { code: "permission_not_applicable", permissions: ["roles:manage"] },
    { code: "escalation", permissions: ["catalog:read", "keys:manage"] }
  ])("answers $code for $permissions", ({ code, permissions }) => {
    expect(checkNewRole({ access, catalog, role: { permissions, scopeKind: "workspace" } })).toStrictEqual({
      code,
      ok: false
    });
  });
});
