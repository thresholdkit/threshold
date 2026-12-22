import { describe, expect, it, vi } from "vite-plus/test";

import type { OwnerReader } from "../ownership/defineOwnerStore";

import { createTestDb } from "../testing/testDb.testUtils";
import { type BindingReader, createAuthorizer } from "./authorizer";

const chain = [{ id: "w1", kind: "workspace" }, { id: "r1", kind: "region" }, { kind: "instance" }] as const;
const catalog = new Map([
  ["catalog:read", ["instance", "region", "workspace"]],
  ["roles:manage", ["instance"]]
]);
const { db } = createTestDb();

const ownedBy = async () => [];
const ownerIs = (owner: Awaited<ReturnType<OwnerReader["ownerOf"]>>) =>
  ({ ownedBy, ownerOf: vi.fn(async () => owner) }) satisfies OwnerReader;

const createFixture = ({
  bindings = { boundRolesOf: async () => [] },
  regionOwner = null
}: {
  bindings?: BindingReader;
  regionOwner?: Awaited<ReturnType<OwnerReader["ownerOf"]>>;
}) => {
  const owners = { instance: ownerIs("user:root"), region: ownerIs(regionOwner), workspace: ownerIs(null) };

  return { authorizer: createAuthorizer({ bindings, catalog, db, owners }), owners };
};

describe("createAuthorizer", () => {
  it("treats the owner of a containing scope as an owner", async () => {
    const { authorizer } = createFixture({ regionOwner: "user:1" });

    expect(await authorizer.accessAt({ chain, principal: "user:1" })).toStrictEqual({
      isOwner: true,
      permissions: new Set(["catalog:read"])
    });
  });

  it("gives nothing to a subject without bindings or ownership", async () => {
    const { authorizer } = createFixture({ regionOwner: "user:2" });

    expect(await authorizer.accessAt({ chain, principal: "user:1" })).toStrictEqual({
      isOwner: false,
      permissions: new Set()
    });
  });

  it("uses the bindings of the principal", async () => {
    const boundRolesOf = vi.fn(async () => [{ permissions: ["catalog:read"], scope: chain[0] }]);
    const { authorizer } = createFixture({ bindings: { boundRolesOf } });

    const access = await authorizer.accessAt({ chain, principal: "user:1" });

    expect(access).toStrictEqual({ isOwner: false, permissions: new Set(["catalog:read"]) });
    expect(boundRolesOf).toHaveBeenCalledExactlyOnceWith({ db, subject: "user:1" });
  });

  it("asks each owner store once, with the id of its scope", async () => {
    const { authorizer, owners } = createFixture({});

    await authorizer.accessAt({ chain, principal: "user:1" });

    expect(owners.workspace.ownerOf).toHaveBeenCalledExactlyOnceWith({ db, scopeId: "w1" });
    expect(owners.region.ownerOf).toHaveBeenCalledExactlyOnceWith({ db, scopeId: "r1" });
    expect(owners.instance.ownerOf).toHaveBeenCalledExactlyOnceWith({ db, scopeId: "instance" });
  });
});
