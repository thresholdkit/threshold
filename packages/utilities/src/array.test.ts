import { describe, expect, it } from "vite-plus/test";

import { unique } from "./array";

describe("unique", () => {
  it("keeps each value once, in the order it first appears", () => {
    expect(unique(["b", "a", "b", "c", "a"])).toStrictEqual(["b", "a", "c"]);
  });

  it("takes any iterable", () => {
    expect(unique(new Map([["x", 1]]).keys())).toStrictEqual(["x"]);
    expect(unique("abba")).toStrictEqual(["a", "b"]);
  });

  it("compares objects by reference", () => {
    const first = { id: "a" };
    const second = { id: "a" };

    expect(unique([first, second, first])).toStrictEqual([first, second]);
  });
});
