import { ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { OwnerStore } from "../ownership/defineOwnerStore";

import { createTestDb } from "../testing/testDb.testUtils";
import { readVisibility } from "./visibility";

const { db } = createTestDb();
const boundWorkspace = { id: "w1", kind: "workspace" };
const caller = {
  boundRoles: [{ ownerScope: null, permissions: [], scope: boundWorkspace }],
  ownsInstance: false,
  subject: "user:1"
} as const;

const storeOwning = (ids: ReadonlyArray<string>) => ({
  ownedBy: vi.fn<OwnerStore["ownedBy"]>(async () => ids),
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async () => []
});

describe("readVisibility", () => {
  it("lists the scopes the caller is bound on without asking a store", () => {
    const owners = { workspace: storeOwning(["w2"]) };

    expect(readVisibility({ caller, db, owners })).toStrictEqual({
      bound: [boundWorkspace],
      everything: false,
      owned: expect.any(Function)
    });
    expect(owners.workspace.ownedBy).not.toHaveBeenCalled();
  });

  it("asks each store for the owned scopes when they are first read, and once", async () => {
    const owners = { region: storeOwning(["r1"]), workspace: storeOwning(["w2", "w3"]) };
    const visibility = readVisibility({ caller, db, owners });

    if (visibility.everything) {
      throw new Error("The caller does not own the instance.");
    }

    const owned = [
      { id: "r1", kind: "region" },
      { id: "w2", kind: "workspace" },
      { id: "w3", kind: "workspace" }
    ];

    expect(await visibility.owned()).toStrictEqual(owned);
    expect(await visibility.owned()).toStrictEqual(owned);
    expect(owners.region.ownedBy).toHaveBeenCalledExactlyOnceWith({ db, subjects: ["user:1"] });
  });

  it("shows the instance owner everything and asks no store", () => {
    const owners = { workspace: storeOwning(["w2"]) };

    expect(readVisibility({ caller: { ...caller, ownsInstance: true }, db, owners })).toStrictEqual({
      everything: true
    });
    expect(owners.workspace.ownedBy).not.toHaveBeenCalled();
  });
});
