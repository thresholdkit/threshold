import { MAX_KEY_LENGTH } from "@thresholdkit/domain";
import { describe, expect, it } from "vite-plus/test";

import { checksumSchema, keySchema } from "./primitives";

const CHECKSUM_LENGTH = 64;

describe("checksumSchema", () => {
  it("accepts a 64-char lowercase hex checksum", () => {
    expect(checksumSchema.safeParse("a".repeat(CHECKSUM_LENGTH)).success).toBe(true);
  });

  it.each([
    { checksum: "A".repeat(CHECKSUM_LENGTH), what: "uppercase" },
    { checksum: "a".repeat(CHECKSUM_LENGTH - 1), what: "63 chars" },
    { checksum: "a".repeat(CHECKSUM_LENGTH + 1), what: "65 chars" }
  ])("rejects $what", ({ checksum }) => {
    expect(checksumSchema.safeParse(checksum).success).toBe(false);
  });
});

describe("keySchema", () => {
  it.each([
    { accepted: false, length: 0 },
    { accepted: true, length: MAX_KEY_LENGTH },
    { accepted: false, length: MAX_KEY_LENGTH + 1 }
  ])("answers $accepted for a key of $length chars", ({ accepted, length }) => {
    expect(keySchema.safeParse("a".repeat(length)).success).toBe(accepted);
  });
});
