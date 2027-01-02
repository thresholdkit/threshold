import type { ReadonlyList } from "@thresholdkit/utilities";

import { describe, expect, it } from "vite-plus/test";

import type { ScopeChain, ScopeRef } from "../structure/defineStructure";

import { createPermissions } from "./createPermissions";
import { type BoundRole, effectivePermissions } from "./effectivePermissions";
import { accessPermissions } from "./permissions";
import { checkNewRole } from "./rules";

const sessionPermissions = createPermissions("sessions", ["end"]);
const workspacePermissions = createPermissions("workspaces", ["delete"]);
const instance = { kind: "instance" } as const;
const region = { id: "r1", kind: "region" };
const regionW1 = { id: "w1", kind: "region" };
const workspace = { id: "w1", kind: "workspace" };
const otherWorkspace = { id: "w2", kind: "workspace" };
const catalog = new Map([
  [accessPermissions.bindingsManage, ["instance", "region", "workspace"]],
  [accessPermissions.catalogRead, ["instance", "region", "workspace"]],
  [accessPermissions.rolesManage, ["instance"]],
  [sessionPermissions.end, ["workspace"]],
  [workspacePermissions.delete, ["instance", "region"]]
]);

const permissionsWith = ({
  boundRoles = [],
  chain = [workspace, region, instance],
  ownedScopes = []
}: {
  boundRoles?: ReadonlyList<BoundRole>;
  chain?: ScopeChain;
  ownedScopes?: ReadonlyList<ScopeRef>;
}) => [...effectivePermissions({ boundRoles, catalog, chain, ownedScopes })].toSorted();

describe("effectivePermissions", () => {
  it("gives the owner of the target what applies there", () => {
    expect(permissionsWith({ ownedScopes: [workspace] })).toStrictEqual([
      "bindings:manage",
      "catalog:read",
      "sessions:end"
    ]);
  });

  it("gives the owner of a containing scope what applies at every scope below", () => {
    expect(permissionsWith({ ownedScopes: [region] })).toStrictEqual([
      "bindings:manage",
      "catalog:read",
      "sessions:end",
      "workspaces:delete"
    ]);
  });

  it("gives the instance owner every permission in the catalog, whatever kind it applies at", () => {
    expect(permissionsWith({ chain: [instance], ownedScopes: [instance] })).toStrictEqual([
      "bindings:manage",
      "catalog:read",
      "roles:manage",
      "sessions:end",
      "workspaces:delete"
    ]);
  });

  it("gives the owner of a scope nothing above it", () => {
    expect(permissionsWith({ chain: [region, instance], ownedScopes: [workspace] })).toStrictEqual([]);
  });

  it("lets the instance owner create a workspace role with a workspace-only permission", () => {
    const access = {
      isOwner: true,
      permissions: effectivePermissions({ boundRoles: [], catalog, chain: [instance], ownedScopes: [instance] })
    };

    expect(
      checkNewRole({ access, catalog, role: { permissions: [sessionPermissions.end], scopeKind: "workspace" } })
    ).toStrictEqual({ ok: true });
  });

  it("applies a binding to every scope below it", () => {
    expect(
      permissionsWith({
        boundRoles: [{ ownerScope: null, permissions: [accessPermissions.catalogRead], scope: instance }]
      })
    ).toStrictEqual(["catalog:read"]);
  });

  it("ignores a binding on another scope of the same kind", () => {
    expect(
      permissionsWith({
        boundRoles: [{ ownerScope: null, permissions: [accessPermissions.catalogRead], scope: otherWorkspace }]
      })
    ).toStrictEqual([]);
  });

  it("ignores a binding and an ownership on a region that is not in the chain, even with the same id", () => {
    expect(
      permissionsWith({
        boundRoles: [{ ownerScope: null, permissions: [accessPermissions.catalogRead], scope: regionW1 }],
        ownedScopes: [regionW1]
      })
    ).toStrictEqual([]);
  });

  it("gives the owner of both a workspace and its region the permissions of the region owner", () => {
    expect(permissionsWith({ ownedScopes: [workspace, region] })).toStrictEqual([
      "bindings:manage",
      "catalog:read",
      "sessions:end",
      "workspaces:delete"
    ]);
  });

  it("gives nothing for a role without permissions", () => {
    expect(permissionsWith({ boundRoles: [{ ownerScope: null, permissions: [], scope: workspace }] })).toStrictEqual(
      []
    );
  });

  it("ignores permissions that do not apply at the bound kind or are not in the catalog", () => {
    const boundRoles = [
      {
        ownerScope: null,
        permissions: [accessPermissions.rolesManage, "gone:do", accessPermissions.catalogRead],
        scope: workspace
      }
    ];

    expect(permissionsWith({ boundRoles })).toStrictEqual(["catalog:read"]);
  });

  it("adds bindings to ownership", () => {
    const boundRoles = [{ ownerScope: null, permissions: [workspacePermissions.delete], scope: region }];

    expect(permissionsWith({ boundRoles, ownedScopes: [workspace] })).toStrictEqual([
      "bindings:manage",
      "catalog:read",
      "sessions:end",
      "workspaces:delete"
    ]);
  });

  it.each([
    { bound: workspace, owner: "the target" },
    { bound: region, owner: "the target, bound on a containing scope" }
  ])("counts a role owned by $owner", ({ bound }) => {
    const boundRoles = [{ ownerScope: workspace, permissions: [accessPermissions.catalogRead], scope: bound }];

    expect(permissionsWith({ boundRoles })).toStrictEqual(["catalog:read"]);
  });

  it("counts a role owned by a containing scope", () => {
    const boundRoles = [{ ownerScope: region, permissions: [accessPermissions.catalogRead], scope: workspace }];

    expect(permissionsWith({ boundRoles })).toStrictEqual(["catalog:read"]);
  });

  it.each([workspace, region, instance])("gives nothing for another scope's role bound on the $kind", (scope) => {
    const boundRoles = [{ ownerScope: otherWorkspace, permissions: [accessPermissions.catalogRead], scope }];

    expect(permissionsWith({ boundRoles })).toStrictEqual([]);
  });

  it("gives nothing for the role of a scope of another kind that has the id of one in the chain", () => {
    const boundRoles = [{ ownerScope: regionW1, permissions: [accessPermissions.catalogRead], scope: workspace }];

    expect(permissionsWith({ boundRoles })).toStrictEqual([]);
  });

  it("gives nothing for an owned role bound outside the chain", () => {
    const boundRoles = [{ ownerScope: region, permissions: [accessPermissions.catalogRead], scope: otherWorkspace }];

    expect(permissionsWith({ boundRoles })).toStrictEqual([]);
  });
});
