import { describe, expect, it } from "vite-plus/test";

import { catalogResponseSchema, ledgerResponseSchema } from "./catalog";

const CHECKSUM_LENGTH = 64;

describe("catalogResponseSchema", () => {
  it("round-trips the empty catalog", () => {
    const catalog = { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null };

    expect(catalogResponseSchema.parse(catalog)).toStrictEqual(catalog);
  });

  it.each(["limits", "namespaces", "plans"])("rejects a non-empty %s map", (kind) => {
    const empty = { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null };
    const catalog = { ...empty, [kind]: { sso: {} } };

    expect(catalogResponseSchema.safeParse(catalog).success).toBe(false);
  });

  it.each([
    { grant: { type: "boolean" }, kind: "boolean" },
    { grant: { max: 365, min: 1, type: "number", valueType: "integer" }, kind: "integer with bounds" },
    { grant: { max: null, min: null, type: "number", valueType: "decimal" }, kind: "decimal without bounds" },
    { grant: { options: ["priority", "standard"], type: "enum" }, kind: "enum" },
    { grant: { options: ["claude", "gpt"], type: "enumSet" }, kind: "enumSet" }
  ])("round-trips a grant of kind $kind", ({ grant }) => {
    const catalog = { grants: { example: grant }, limits: {}, namespaces: {}, plans: {}, version: 3 };

    expect(catalogResponseSchema.parse(catalog)).toStrictEqual(catalog);
  });

  it("refuses a number without a value type", () => {
    const catalog = {
      grants: { "history-days": { max: 365, min: 1, type: "number" } },
      limits: {},
      namespaces: {},
      plans: {},
      version: 3
    };

    expect(catalogResponseSchema.safeParse(catalog).success).toBe(false);
  });

  it("refuses bounds on a boolean", () => {
    const catalog = { grants: { sso: { max: 1, type: "boolean" } }, limits: {}, namespaces: {}, plans: {}, version: 3 };

    expect(catalogResponseSchema.safeParse(catalog).success).toBe(false);
  });

  it("keeps a grant named constructor", () => {
    const catalog = {
      grants: { constructor: { type: "boolean" } },
      limits: {},
      namespaces: {},
      plans: {},
      version: 3
    };

    const parsed = catalogResponseSchema.parse(catalog);

    expect(Object.hasOwn(parsed.grants, "constructor")).toBe(true);
    expect(parsed.grants.constructor).toStrictEqual({ type: "boolean" });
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
