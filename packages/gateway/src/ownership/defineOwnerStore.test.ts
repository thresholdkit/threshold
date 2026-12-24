import type { Transaction } from "kysely";

import { ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { createTestDb } from "../testing/testDb.testUtils";
import { type OwnerReader, type OwnerStore, defineOwnerStore } from "./defineOwnerStore";

const inTransaction = <Result>(run: (tx: Transaction<unknown>) => Promise<Result>) =>
  createTestDb().db.transaction().execute(run);

// Workspaces whose owners are in memory. `transferAll` can write only rows named by id, so it reads them first.
const createWorkspaces = (owners: Record<string, Subject>) => {
  const ownedBy = vi.fn<OwnerReader["ownedBy"]>(async ({ subjects }) =>
    Object.entries(owners).flatMap(([id, owner]) => (subjects.includes(owner) ? [id] : []))
  );
  const store = defineOwnerStore({
    ownedBy,
    ownerOf: async ({ scopeId }) => owners[scopeId] ?? null,
    transfer: async () => ok(),
    transferAll: async ({ ownedBy, previousOwners, to, tx }) => {
      const ids = await ownedBy({ db: tx, subjects: previousOwners });

      for (const id of ids) {
        owners[id] = to;
      }

      return ids;
    }
  });

  return { ownedBy, store };
};

// A store whose every method reads its own state through `this`.
class WorkspaceStore {
  readonly owners: Record<string, Subject> = { atlas: "key:1", beacon: "key:2" };

  async ownedBy({ subjects }: Parameters<OwnerReader["ownedBy"]>[0]) {
    return Object.entries(this.owners).flatMap(([id, owner]) => (subjects.includes(owner) ? [id] : []));
  }

  async ownerOf({ scopeId }: Parameters<OwnerReader["ownerOf"]>[0]) {
    return this.owners[scopeId] ?? null;
  }

  async transfer({ scopeId, to }: Parameters<OwnerStore["transfer"]>[0]) {
    this.owners[scopeId] = to;

    return ok();
  }

  async transferAll({
    ownedBy,
    previousOwners,
    to,
    tx
  }: Parameters<OwnerStore["transferAll"]>[0] & Pick<OwnerReader, "ownedBy">) {
    const ids = await ownedBy({ db: tx, subjects: previousOwners });

    for (const id of ids) {
      this.owners[id] = to;
    }

    return ids;
  }
}

describe("defineOwnerStore", () => {
  it("moves what the store's own reader finds, reading in the caller's transaction", async () => {
    const owners: Record<string, Subject> = { atlas: "key:1", beacon: "key:2", comet: "key:3" };
    const { ownedBy, store } = createWorkspaces(owners);

    await inTransaction(async (tx) => {
      const moved = await store.transferAll({ previousOwners: ["key:1", "key:2"], to: "key:9", tx, within: null });

      expect(moved).toStrictEqual(["atlas", "beacon"]);
      expect(ownedBy).toHaveBeenCalledExactlyOnceWith({ db: tx, subjects: ["key:1", "key:2"] });
    });

    expect(owners).toStrictEqual({ atlas: "key:9", beacon: "key:9", comet: "key:3" });
  });

  it("hands over the declared reader, whatever the caller passes or replaces on the store", async () => {
    const { ownedBy, store } = createWorkspaces({ atlas: "key:1" });
    const replaced = vi.spyOn(store, "ownedBy");
    const passed = vi.fn<OwnerReader["ownedBy"]>(async () => []);

    await inTransaction(async (tx) => {
      const call = { ownedBy: passed, previousOwners: ["key:1"] as const, to: "key:9" as const, tx, within: null };

      expect(await store.transferAll(call)).toStrictEqual(["atlas"]);
    });

    expect(ownedBy).toHaveBeenCalledOnce();
    expect(passed).not.toHaveBeenCalled();
    expect(replaced).not.toHaveBeenCalled();
  });

  it("answers through all four operations for a store written as a class", async () => {
    const declared = new WorkspaceStore();
    const store = defineOwnerStore(declared);

    await inTransaction(async (tx) => {
      expect(await store.ownedBy({ db: tx, subjects: ["key:1"] })).toStrictEqual(["atlas"]);
      expect(await store.ownerOf({ db: tx, scopeId: "beacon" })).toBe("key:2");
      expect(await store.transfer({ from: "key:2", scopeId: "beacon", to: "key:1", tx })).toStrictEqual(ok());

      const moved = await store.transferAll({ previousOwners: ["key:1"], to: "key:9", tx, within: null });

      expect(moved).toStrictEqual(["atlas", "beacon"]);
    });

    expect(declared.owners).toStrictEqual({ atlas: "key:9", beacon: "key:9" });
  });

  it("runs a transferAll that reads nothing first", async () => {
    const ownedBy = vi.fn<OwnerReader["ownedBy"]>(async () => []);
    const store = defineOwnerStore({
      ownedBy,
      ownerOf: async () => null,
      transfer: async () => ok(),
      transferAll: async ({ previousOwners }) => previousOwners
    });

    await inTransaction(async (tx) => {
      const moved = await store.transferAll({ previousOwners: ["key:1"], to: "key:9", tx, within: null });

      expect(moved).toStrictEqual(["key:1"]);
    });

    expect(ownedBy).not.toHaveBeenCalled();
  });
});
