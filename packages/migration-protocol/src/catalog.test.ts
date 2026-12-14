import { describe, expect, it } from "vite-plus/test";

import { catalogResponseSchema, ledgerResponseSchema } from "./catalog";

const CHECKSUM_LENGTH = 64;

describe("catalogResponseSchema", () => {
  it("round-trips the empty catalog", () => {
    const catalog = { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null };

    expect(catalogResponseSchema.parse(catalog)).toStrictEqual(catalog);
  });

  it("rejects a non-empty model map", () => {
    const catalog = { grants: { sso: {} }, limits: {}, namespaces: {}, plans: {}, version: null };

    expect(catalogResponseSchema.safeParse(catalog).success).toBe(false);
  });
});

describe("ledgerResponseSchema", () => {
  it("round-trips a ledger", () => {
    const ledger = [{ catalogVersion: 1, checksum: "c".repeat(CHECKSUM_LENGTH), name: "1796855800165_init" }];

    expect(ledgerResponseSchema.parse(ledger)).toStrictEqual(ledger);
  });

  it("rejects a ledger entry with a bad checksum", () => {
    const ledger = [{ catalogVersion: 1, checksum: "C", name: "1796855800165_init" }];

    expect(ledgerResponseSchema.safeParse(ledger).success).toBe(false);
  });
});
