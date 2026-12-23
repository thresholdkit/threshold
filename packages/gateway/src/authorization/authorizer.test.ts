import { describe, expect, it, vi } from "vite-plus/test";

import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { BoundRole } from "./effectivePermissions";

import { createTestDb } from "../testing/testDb.testUtils";
import { defineAuthorizer } from "./authorizer";

const chain = [{ id: "w1", kind: "workspace" }, { id: "r1", kind: "region" }, { kind: "instance" }] as const;
const catalog = new Map([
  ["catalog:read", ["instance", "region", "workspace"]],
  ["roles:manage", ["instance"]]
]);
const readAtWorkspace = { ownerScope: null, permissions: ["catalog:read"], scope: chain[0] };
const readPolicy = { permission: "catalog:read" };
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
}: { boundRoles?: readonly BoundRole[]; ownsInstance?: boolean } = {}): Caller => ({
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

  it("asks each owner store below the instance once, with the id of its scope", async () => {
    const { authorizer, region, workspace } = createFixture();

    await authorizer.accessAt({ caller: callerWith(), chain });

    expect(workspace.ownerOf).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scopeId: "w1" }));
    expect(region.ownerOf).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scopeId: "r1" }));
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
      boundRoles: [{ ownerScope: null, permissions: ["catalog:read"], scope: { id: "w2", kind: "workspace" } }]
    });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(false);
  });

  it("takes a binding to another scope's role as no relation and no permission", async () => {
    const { authorizer } = createFixture();
    const caller = callerWith({ boundRoles: [{ ...readAtWorkspace, ownerScope: { id: "w2", kind: "workspace" } }] });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(false);
    expect(await authorizer.allows({ caller, chain, policy: readPolicy })).toBe(false);
  });

  it("allows an open policy to a caller bound to a role of a scope in the chain", async () => {
    const { authorizer } = createFixture();
    const caller = callerWith({ boundRoles: [{ ...readAtWorkspace, ownerScope: chain[1] }] });

    expect(await authorizer.allows({ caller, chain, policy: openPolicy })).toBe(true);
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

  it("adds what ownership gives to what bindings give in the full access", async () => {
    const { authorizer } = createFixture({ ownedRegion: "r1" });
    const caller = callerWith({
      boundRoles: [{ ownerScope: null, permissions: ["roles:manage"], scope: { kind: "instance" } }]
    });

    expect(await authorizer.accessAt({ caller, chain })).toStrictEqual({
      isOwner: true,
      permissions: new Set(["roles:manage", "catalog:read"])
    });
  });
});
