import { describe, expect, it, vi } from "vite-plus/test";

import { createFailureReport } from "./applyStream";

describe("createFailureReport", () => {
  it("reports an error once, also when the listener throws", () => {
    const failure = new Error("the apply failed");
    const onError = vi.fn(() => {
      throw new Error("the listener failed");
    });
    const report = createFailureReport(onError);

    expect(() => report(failure)).toThrow("the listener failed");
    report(failure);

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  });
});
