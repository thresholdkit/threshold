import { describe, expect, it } from "vite-plus/test";

import type { LedgerEntry } from "./applyStore";

import { checkBegin, headOf } from "./checkBegin";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const OTHER_CHECKSUM = "b".repeat(CHECKSUM_LENGTH);

const ledger = [
  { catalogVersion: 1, checksum: CHECKSUM, name: "001-first" },
  { catalogVersion: 2, checksum: CHECKSUM, name: "002-second" }
] as const satisfies LedgerEntry[];

const check = (
  overrides: Partial<Parameters<typeof checkBegin>[0]["file"]> & { expectedHeadVersion?: number | null }
) => {
  const { expectedHeadVersion = 2, ...file } = overrides;

  return checkBegin({ expectedHeadVersion, file: { checksum: CHECKSUM, migration: "003-third", ...file }, ledger });
};

describe("checkBegin", () => {
  it("accepts a new migration that sorts after the last applied one on the expected head", () => {
    expect(check({})).toEqual({ ok: true });
  });

  it("accepts the first migration on an empty ledger with a null head", () => {
    expect(
      checkBegin({
        expectedHeadVersion: null,
        file: { checksum: CHECKSUM, migration: "001-first" },
        ledger: []
      })
    ).toEqual({ ok: true });
  });

  it("refuses a head that differs from the expected one, including a null head", () => {
    expect(check({ expectedHeadVersion: null })).toMatchObject({ code: "headMismatch", ok: false });
    expect(
      checkBegin({ expectedHeadVersion: 2, file: { checksum: CHECKSUM, migration: "001-first" }, ledger: [] })
    ).toMatchObject({ code: "headMismatch" });
  });

  it("answers alreadyApplied even when the expected head is stale", () => {
    expect(
      checkBegin({
        expectedHeadVersion: null,
        file: { checksum: CHECKSUM, migration: "001-first" },
        ledger: [ledger[0]]
      })
    ).toMatchObject({ code: "alreadyApplied", ok: false });
  });

  it("answers checksumMismatch before headMismatch", () => {
    expect(check({ checksum: OTHER_CHECKSUM, expectedHeadVersion: 1, migration: "002-second" })).toMatchObject({
      code: "checksumMismatch"
    });
  });

  it("derives the head from the last ledger entry", () => {
    const next = { checksum: CHECKSUM, migration: "003-third" };

    expect(checkBegin({ expectedHeadVersion: 1, file: next, ledger })).toMatchObject({ code: "headMismatch" });
    expect(checkBegin({ expectedHeadVersion: 2, file: next, ledger })).toEqual({ ok: true });
  });

  it("refuses a migration already applied with the same checksum", () => {
    expect(check({ migration: "002-second" })).toMatchObject({ code: "alreadyApplied" });
  });

  it("refuses an applied name whose checksum changed", () => {
    expect(check({ checksum: OTHER_CHECKSUM, migration: "002-second" })).toMatchObject({ code: "checksumMismatch" });
  });

  it("refuses a new name that sorts before the last applied one", () => {
    expect(check({ migration: "001-zero" })).toMatchObject({ code: "outOfOrder" });
  });

  it("compares names by code unit, so an uppercase letter sorts before a lowercase one", () => {
    expect(
      checkBegin({
        expectedHeadVersion: 1,
        file: { checksum: CHECKSUM, migration: "B-migration" },
        ledger: [{ catalogVersion: 1, checksum: CHECKSUM, name: "b-migration" }]
      })
    ).toMatchObject({ code: "outOfOrder" });
  });
});

describe("headOf", () => {
  it("is null for an empty ledger and the highest version otherwise", () => {
    expect(headOf([])).toBeNull();
    expect(headOf(ledger)).toBe(2);
  });
});
