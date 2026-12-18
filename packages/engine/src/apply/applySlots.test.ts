import { describe, expect, it } from "vite-plus/test";

import { createApplySlots } from "./applySlots";

describe("createApplySlots", () => {
  it("refuses once the cap is reached and accepts again after a release", () => {
    const slots = createApplySlots({ max: 2 });

    expect([slots.tryAcquire(), slots.tryAcquire(), slots.tryAcquire()]).toStrictEqual([true, true, false]);

    slots.release();

    expect(slots.tryAcquire()).toBe(true);
  });
});
