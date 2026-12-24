import { describe, expect, it } from "vite-plus/test";

import { checkGrant, checkNewRole, checkRevoke, isAllowed } from "./rules";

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
});

describe("checkGrant", () => {
  const viewer = { permissions: ["catalog:read"], scopeKind: "workspace" };

  it("lets a holder of more grant a smaller role", () => {
    const access = accessWith("bindings:manage", "catalog:read", "keys:manage");

    expect(checkGrant({ access, role: viewer, targetKind: "workspace" })).toStrictEqual({ ok: true });
  });

  it("refuses an owner a permission it does not hold", () => {
    const owner = { ...accessWith("bindings:manage"), isOwner: true };

    expect(checkGrant({ access: owner, role: viewer, targetKind: "workspace" })).toStrictEqual({
      code: "escalation",
      ok: false
    });
  });

  it.each([
    { access: accessWith("catalog:read"), code: "forbidden", targetKind: "workspace" },
    { access: accessWith("bindings:manage", "catalog:read"), code: "kind_mismatch", targetKind: "instance" },
    { access: accessWith("bindings:manage"), code: "escalation", targetKind: "workspace" }
  ])("answers $code", ({ access, code, targetKind }) => {
    expect(checkGrant({ access, role: viewer, targetKind })).toStrictEqual({ code, ok: false });
  });
});

describe("checkRevoke", () => {
  const access = accessWith("bindings:manage", "catalog:read");
  const revoke = ({ permissions, targetKind }: { permissions: readonly string[]; targetKind: string }) =>
    checkRevoke({ access, catalog, role: { permissions }, targetKind });

  it.each([
    { permissions: ["catalog:read"], targetKind: "workspace" },
    // Applies at the instance only, so it grants nothing at a workspace.
    { permissions: ["catalog:read", "roles:manage"], targetKind: "workspace" },
    { permissions: ["catalog:read", "gone:do"], targetKind: "instance" }
  ])("takes away $permissions at $targetKind", ({ permissions, targetKind }) => {
    expect(revoke({ permissions, targetKind })).toStrictEqual({ ok: true });
  });

  it.each([{ permissions: ["keys:manage"] }, { permissions: ["roles:manage"] }])(
    "answers escalation for $permissions, which the caller does not hold",
    ({ permissions }) => {
      expect(revoke({ permissions, targetKind: "instance" })).toStrictEqual({ code: "escalation", ok: false });
    }
  );

  it("answers forbidden without bindings:manage, whoever owns the scope", () => {
    const owner = { ...accessWith("catalog:read"), isOwner: true };

    expect(checkRevoke({ access: owner, catalog, role: { permissions: [] }, targetKind: "instance" })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
  });
});

describe("checkNewRole", () => {
  const access = accessWith("catalog:read", "roles:manage");

  it.each([{ permissions: ["catalog:read"] }, { permissions: [] }])("accepts $permissions", ({ permissions }) => {
    expect(checkNewRole({ access, catalog, role: { permissions, scopeKind: "workspace" } })).toStrictEqual({
      ok: true
    });
  });

  it("lets an owner give a permission it does not hold, but not one that does not apply", () => {
    const owner = { ...accessWith("roles:manage"), isOwner: true };
    const check = (...permissions: readonly string[]) =>
      checkNewRole({ access: owner, catalog, role: { permissions, scopeKind: "workspace" } });

    expect(check("keys:manage")).toStrictEqual({ ok: true });
    expect(check("roles:manage")).toStrictEqual({ code: "permission_not_applicable", ok: false });
    expect(check("catalog:raed")).toStrictEqual({ code: "unknown_permission", ok: false });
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
