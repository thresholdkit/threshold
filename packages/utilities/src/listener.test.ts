import { describe, expect, it, vi } from "vite-plus/test";

import { toSafeListener } from "./listener";

const failure = new Error("the listener failed");

// The test runner fails a run that leaves a rejection unhandled.
describe("toSafeListener", () => {
  it.each([
    {
      listener: (_told: string) => {
        throw failure;
      },
      what: "throws"
    },
    { listener: async (_told: string) => Promise.reject(failure), what: "is async and rejects" }
  ])("tells a listener that $what, and nothing comes of it", ({ listener }) => {
    const told = vi.fn(listener);

    expect(() => toSafeListener(told)("news")).not.toThrow();
    expect(told).toHaveBeenCalledExactlyOnceWith("news");
  });

  it("does not wait for the listener", () => {
    expect(toSafeListener(async () => new Promise<void>(() => {}))("news")).toBeUndefined();
  });
});
