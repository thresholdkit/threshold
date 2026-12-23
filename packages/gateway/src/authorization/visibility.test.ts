import { ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { OwnerStore } from "../ownership/defineOwnerStore";

import { createTestDb } from "../testing/testDb.testUtils";
import { readVisibility } from "./visibility";

const { db } = createTestDb();
const boundWorkspace = { id: "w1", kind: "workspace" };
const caller = {
  boundRoles: [{ ownerScopeId: null, permissions: [], scope: boundWorkspace }],
  ownsInstance: false,
  subject: "user:1"
} as const;

const storeOwning = (ids: readonly string[]) => ({
  ownedBy: vi.fn<OwnerStore["ownedBy"]>(async () => ids),
  ownerOf: async () => null,
  transfer: async () => ok()
});

describe("readVisibility", () => {
  it("lists the scopes the caller is bound on and owns", async () => {
    const owners = { region: storeOwning(["r1"]), workspace: storeOwning(["w2", "w3"]) };

    expect(await readVisibility({ caller, db, owners })).toStrictEqual({
      bound: [boundWorkspace],
      everything: false,
      owned: [
        { id: "r1", kind: "region" },
        { id: "w2", kind: "workspace" },
        { id: "w3", kind: "workspace" }
      ]
    });
    expect(owners.region.ownedBy).toHaveBeenCalledExactlyOnceWith({ db, subject: "user:1" });
  });

  it("shows the instance owner everything and asks no store", async () => {
    const owners = { workspace: storeOwning(["w2"]) };

    expect(await readVisibility({ caller: { ...caller, ownsInstance: true }, db, owners })).toStrictEqual({
      everything: true
    });
    expect(owners.workspace.ownedBy).not.toHaveBeenCalled();
  });
});
