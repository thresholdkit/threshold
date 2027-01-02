import { describe, expect, it, vi } from "vite-plus/test";

import type { EngineDB } from "../database/engineDb";
import type { InstanceGate, TenantTransaction } from "../runtime/storagePort";

import { createKyselyApplyStore } from "./kyselyApplyStore";

describe("createKyselyApplyStore", () => {
  // The next file of a dry run writes in the same transaction, with constraints deferred as in the first.
  it("checks the constraints at once and then defers them again", async () => {
    const setConstraints = vi.fn(async () => undefined);
    const store = createKyselyApplyStore({
      instanceGate: {} as InstanceGate,
      tx: { setConstraints } as unknown as TenantTransaction<EngineDB>
    });

    await store.settleConstraints();

    expect(setConstraints.mock.calls).toStrictEqual([["immediate"], ["deferred"]]);
  });
});
