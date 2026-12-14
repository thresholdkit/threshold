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

  it("returns -1 when the left name sorts first", () => {
    expect(compareMigrationNames({ name: "a" }, { name: "b" })).toBe(-1);
  });

  it("returns 1 when the left name sorts after", () => {
    expect(compareMigrationNames({ name: "b" }, { name: "a" })).toBe(1);
  });

  it("orders timestamp-prefixed names by timestamp", () => {
    const names = [{ name: "1796855801758_b" }, { name: "1796855800165_a" }].toSorted(compareMigrationNames);

    expect(names.map(({ name }) => name)).toStrictEqual(["1796855800165_a", "1796855801758_b"]);
  });
});
