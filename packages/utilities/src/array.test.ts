import { describe, expect, it } from "vite-plus/test";

import { unique } from "./array";

describe("unique", () => {
  it("keeps each value once, in the order it first appears", () => {
    expect(unique(["b", "a", "b", "c", "a"])).toStrictEqual(["b", "a", "c"]);
  });
});
