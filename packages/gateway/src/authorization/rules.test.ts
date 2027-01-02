import type { ReadonlyList } from "@thresholdkit/utilities";

import { describe, expect, it } from "vite-plus/test";

import { accessPermissions } from "./permissions";
import { checkGrant, checkNewRole, checkRevoke, isAllowed } from "./rules";

const accessWith = (...permissions: readonly string[]) => ({ isOwner: false, permissions: new Set(permissions) });

const catalog = new Map([
  [accessPermissions.catalogRead, ["instance", "workspace"]],
  [accessPermissions.keysManage, ["instance", "workspace"]],
  [accessPermissions.rolesManage, ["instance"]]
]);

describe("isAllowed", () => {
  it("checks an owner policy against ownership, not permissions", () => {
    expect(isAllowed({ access: { isOwner: true, permissions: new Set() }, policy: { owner: true } })).toBe(true);
    expect(isAllowed({ access: accessWith(accessPermissions.catalogRead), policy: { owner: true } })).toBe(false);
  });
});

describe("checkGrant", () => {
  const viewer = { permissions: [accessPermissions.catalogRead], scopeKind: "workspace" };

  it("lets a holder of more grant a smaller role", () => {
    const access = accessWith(
      accessPermissions.bindingsManage,
      accessPermissions.catalogRead,
      accessPermissions.keysManage
    );

    expect(checkGrant({ access, role: viewer, targetKind: "workspace" })).toStrictEqual({ ok: true });
  });

  it("refuses an owner a permission it does not hold", () => {
    const owner = { ...accessWith(accessPermissions.bindingsManage), isOwner: true };

    expect(checkGrant({ access: owner, role: viewer, targetKind: "workspace" })).toStrictEqual({
      code: "escalation",
      ok: false
    });
  });

  it.each([
    { access: accessWith(accessPermissions.catalogRead), code: "forbidden", targetKind: "workspace" },
    {
      access: accessWith(accessPermissions.bindingsManage, accessPermissions.catalogRead),
      code: "kind_mismatch",
      targetKind: "instance"
    },
    { access: accessWith(accessPermissions.bindingsManage), code: "escalation", targetKind: "workspace" }
  ])("answers $code", ({ access, code, targetKind }) => {
    expect(checkGrant({ access, role: viewer, targetKind })).toStrictEqual({ code, ok: false });
  });
});

describe("checkRevoke", () => {
  const access = accessWith(accessPermissions.bindingsManage, accessPermissions.catalogRead);
  const revoke = ({ permissions, targetKind }: { permissions: ReadonlyList<string>; targetKind: string }) =>
    checkRevoke({ access, catalog, role: { permissions }, targetKind });

  it.each([
    { permissions: [accessPermissions.catalogRead], targetKind: "workspace" },
    // Applies at the instance only, so it grants nothing at a workspace.
    { permissions: [accessPermissions.catalogRead, accessPermissions.rolesManage], targetKind: "workspace" },
    { permissions: [accessPermissions.catalogRead, "gone:do"], targetKind: "instance" }
  ])("takes away $permissions at $targetKind", ({ permissions, targetKind }) => {
    expect(revoke({ permissions, targetKind })).toStrictEqual({ ok: true });
  });

  it.each([{ permissions: [accessPermissions.keysManage] }, { permissions: [accessPermissions.rolesManage] }])(
    "answers escalation for $permissions, which the caller does not hold",
    ({ permissions }) => {
      expect(revoke({ permissions, targetKind: "instance" })).toStrictEqual({ code: "escalation", ok: false });
    }
  );

  it("answers forbidden without bindings:manage, whoever owns the scope", () => {
    const owner = { ...accessWith(accessPermissions.catalogRead), isOwner: true };

    expect(checkRevoke({ access: owner, catalog, role: { permissions: [] }, targetKind: "instance" })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
  });
});

describe("checkNewRole", () => {
  const access = accessWith(accessPermissions.catalogRead, accessPermissions.rolesManage);

  it.each([{ permissions: [accessPermissions.catalogRead] }, { permissions: [] }])(
    "accepts $permissions",
    ({ permissions }) => {
      expect(checkNewRole({ access, catalog, role: { permissions, scopeKind: "workspace" } })).toStrictEqual({
        ok: true
      });
    }
  );

  it("lets an owner give a permission it does not hold, but not one that does not apply", () => {
    const owner = { ...accessWith(accessPermissions.rolesManage), isOwner: true };
    const check = (...permissions: readonly string[]) =>
      checkNewRole({ access: owner, catalog, role: { permissions, scopeKind: "workspace" } });

    expect(check(accessPermissions.keysManage)).toStrictEqual({ ok: true });
    expect(check(accessPermissions.rolesManage)).toStrictEqual({ code: "permission_not_applicable", ok: false });
    expect(check("catalog:raed")).toStrictEqual({ code: "unknown_permission", ok: false });
  });

  it("answers forbidden without roles:manage", () => {
    const role = { permissions: [], scopeKind: "workspace" };

    expect(checkNewRole({ access: accessWith(accessPermissions.catalogRead), catalog, role })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
  });

  it.each([
    { code: "unknown_permission", permissions: ["catalog:raed"] },
    { code: "permission_not_applicable", permissions: [accessPermissions.rolesManage] },
    { code: "escalation", permissions: [accessPermissions.catalogRead, accessPermissions.keysManage] }
  ])("answers $code for $permissions", ({ code, permissions }) => {
    expect(checkNewRole({ access, catalog, role: { permissions, scopeKind: "workspace" } })).toStrictEqual({
      code,
      ok: false
    });
  });
});
