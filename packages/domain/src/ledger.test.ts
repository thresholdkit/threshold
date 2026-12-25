import { describe, expect, it } from "vite-plus/test";

import { compareMigrationNames } from "./ledger";

describe("compareMigrationNames", () => {
  it("orders names by UTF-16 code unit", () => {
    const names = [{ name: "b" }, { name: "B" }, { name: "a" }].toSorted(compareMigrationNames);

    expect(names.map(({ name }) => name)).toStrictEqual(["B", "a", "b"]);
  });

  it("returns 0 for equal names", () => {
    expect(compareMigrationNames({ name: "a" }, { name: "a" })).toBe(0);
  });
});
