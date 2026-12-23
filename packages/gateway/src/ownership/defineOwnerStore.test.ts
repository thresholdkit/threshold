import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";

import { defineOwnerStore } from "./defineOwnerStore";

describe("defineOwnerStore", () => {
  it("returns the store as it was given", () => {
    const store = {
      ownedBy: async () => [],
      ownerOf: async () => null,
      transfer: async () => ok(),
      transferAll: async () => []
    };

    expect(defineOwnerStore(store)).toBe(store);
  });
});
