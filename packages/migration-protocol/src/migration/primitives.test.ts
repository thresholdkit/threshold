import { MAX_KEY_LENGTH } from "@thresholdkit/domain/ledger";
import { describe, expect, it } from "vite-plus/test";

import { checksumSchema, keySchema } from "./primitives";

const CHECKSUM_LENGTH = 64;

describe("checksumSchema", () => {
  it("accepts a 64-char lowercase hex checksum", () => {
    expect(checksumSchema.safeParse("a".repeat(CHECKSUM_LENGTH)).success).toBe(true);
  });

  it("rejects uppercase, 63 or 65 chars", () => {
    expect(checksumSchema.safeParse("A".repeat(CHECKSUM_LENGTH)).success).toBe(false);
    expect(checksumSchema.safeParse("a".repeat(CHECKSUM_LENGTH - 1)).success).toBe(false);
    expect(checksumSchema.safeParse("a".repeat(CHECKSUM_LENGTH + 1)).success).toBe(false);
  });
});

describe("keySchema", () => {
  it("rejects an empty key and a 256-char key", () => {
    expect(keySchema.safeParse("").success).toBe(false);
    expect(keySchema.safeParse("a".repeat(MAX_KEY_LENGTH + 1)).success).toBe(false);
  });
});
