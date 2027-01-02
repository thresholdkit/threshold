import type { ReadonlyList } from "@thresholdkit/utilities";

import { describe, expect, it, vi } from "vite-plus/test";

import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { BoundRole } from "./effectivePermissions";

import { createTestDb } from "../testing/testDb.testUtils";
import { defineAuthorizer } from "./authorizer";
import { accessPermissions } from "./permissions";

const chain = [{ id: "w1", kind: "workspace" }, { id: "r1", kind: "region" }, { kind: "instance" }] as const;
const catalog = new Map([
  [accessPermissions.catalogRead, ["instance", "region", "workspace"]],
  [accessPermissions.rolesManage, ["instance"]]
]);
const readAtWorkspace = { ownerScope: null, permissions: [accessPermissions.catalogRead], scope: chain[0] };
const readPolicy = { permission: accessPermissions.catalogRead };
const ownerPolicy = { owner: true } as const;
const openPolicy = { list: true } as const;

const ownedBy = async () => [];
// Answers for one scope only, so owning a sibling scope gives nothing here.
const ownerOfScope = (ownedId: string) =>
  ({
    ownedBy,
    ownerOf: vi.fn<OwnerReader["ownerOf"]>(async ({ scopeId }) => (scopeId === ownedId ? "user:1" : null))
  }) satisfies OwnerReader;

const createFixture = ({ ownedRegion = "", ownedWorkspace = "" } = {}) => {
  const { db } = createTestDb();
  const region = ownerOfScope(ownedRegion);
  const workspace = ownerOfScope(ownedWorkspace);
  const owners = { region, workspace };

  return { authorizer: defineAuthorizer({ catalog, db, owners }), region, workspace };
};

const callerWith = ({
  boundRoles = [],
  ownsInstance = false
}: { boundRoles?: ReadonlyList<BoundRole>; ownsInstance?: boolean } = {}): Caller => ({
  boundRoles,
  ownsInstance,
  subject: "user:1"
});

describe("defineAuthorizer", () => {
  it("allows the owner of a containing scope", async () => {
    const { authorizer } = createFixture({ ownedRegion: "r1" });
    const caller = callerWith();

    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(true);
    expect(await authorizer.allows({ caller, chain, policy: ownerPolicy })).toBe(true);
    expect(await authorizer.accessAt({ caller, chain })).toStrictEqual({
      isOwner: true,
      permissions: new Set(["catalog:read"])
    });
  });

  it("refuses a caller with no bindings when no scope has an owner", async () => {
    const { authorizer } = createFixture();
    const caller = callerWith();

    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(false);
    expect(await authorizer.allows({ caller, chain, policy: ownerPolicy })).toBe(false);
    expect(await authorizer.accessAt({ caller, chain })).toStrictEqual({ isOwner: false, permissions: new Set() });
  });

  it("refuses the owner of a sibling scope", async () => {
    const { authorizer } = createFixture({ ownedWorkspace: "w2" });
    const caller = callerWith();

    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(false);
    expect(await authorizer.allows({ caller, chain, policy: ownerPolicy })).toBe(false);
    expect(await authorizer.accessAt({ caller, chain })).toStrictEqual({ isOwner: false, permissions: new Set() });
  });

  it("looks up no owner when a binding already allows the permission", async () => {
    const { authorizer, region, workspace } = createFixture();
    const caller = callerWith({ boundRoles: [readAtWorkspace] });

    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(true);
    expect(workspace.ownerOf).not.toHaveBeenCalled();
    expect(region.ownerOf).not.toHaveBeenCalled();
  });

  it("allows an open policy to any caller at the instance and looks up no owner", async () => {
    const { authorizer, region, workspace } = createFixture();
    const atInstance = [{ kind: "instance" }] as const;

    expect(await authorizer.allows({ caller: callerWith(), chain: atInstance, policy: openPolicy })).toBe(true);
    expect(workspace.ownerOf).not.toHaveBeenCalled();
    expect(region.ownerOf).not.toHaveBeenCalled();
  });

  it.each([
    { scope: chain[0], where: "the target" },
    { scope: chain[1], where: "a containing scope" },
    { scope: chain[2], where: "the instance" }
  ])("allows an open policy to a caller bound on $where and looks up no owner", async ({ scope }) => {
    const { authorizer, region, workspace } = createFixture();
    // The relation is the binding itself, whatever its role holds.
    const caller = callerWith({ boundRoles: [{ ownerScope: null, permissions: [], scope }] });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(true);
    expect(workspace.ownerOf).not.toHaveBeenCalled();
    expect(region.ownerOf).not.toHaveBeenCalled();
  });

  it("refuses an open policy below the instance to a caller with no relation to the chain", async () => {
    const { authorizer } = createFixture({ ownedWorkspace: "w2" });
    const caller = callerWith({
      boundRoles: [
        { ownerScope: null, permissions: [accessPermissions.catalogRead], scope: { id: "w2", kind: "workspace" } }
      ]
    });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(false);
  });

  it("takes a binding to another scope's role as no relation and no permission", async () => {
    const { authorizer } = createFixture();
    const caller = callerWith({ boundRoles: [{ ...readAtWorkspace, ownerScope: { id: "w2", kind: "workspace" } }] });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(false);
    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(false);
  });

  it("allows an open policy to the owner of a scope in the chain", async () => {
    const { authorizer } = createFixture({ ownedRegion: "r1" });

    expect(await authorizer.allows({ caller: callerWith(), chain, policy: openPolicy })).toBe(true);
  });

  it("allows an open policy to the instance owner below the instance and looks up no owner", async () => {
    const { authorizer, region, workspace } = createFixture();
    const caller = callerWith({ ownsInstance: true });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(true);
    expect(workspace.ownerOf).not.toHaveBeenCalled();
    expect(region.ownerOf).not.toHaveBeenCalled();
  });

  // What a name typed as `string` can bring to a policy: a permission that no module declares.
  it.each([
    { caller: callerWith({ ownsInstance: true }), who: "the instance owner" },
    { caller: callerWith(), who: "the owner of a containing scope" },
    {
      caller: callerWith({ boundRoles: [{ ownerScope: null, permissions: ["catalog:raed"], scope: chain[0] }] }),
      who: "a caller whose role holds the name"
    }
  ])("refuses a permission outside the catalog to $who", async ({ caller }) => {
    const { authorizer } = createFixture({ ownedRegion: "r1" });

    expect(await authorizer.allows({ caller, chain, policy: { permission: "catalog:raed" } })).toBe(false);
  });

  it("looks up no owner for the instance owner", async () => {
    const { authorizer, region, workspace } = createFixture();
    const caller = callerWith({ ownsInstance: true });

    expect(await authorizer.allows({ caller, chain, policy: ownerPolicy })).toBe(true);
    expect(await authorizer.accessAt({ caller, chain })).toStrictEqual({
      isOwner: true,
      permissions: new Set(["catalog:read", "roles:manage"])
    });
    expect(workspace.ownerOf).not.toHaveBeenCalled();
    expect(region.ownerOf).not.toHaveBeenCalled();
  });
});
