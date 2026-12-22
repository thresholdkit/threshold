import { describe, expect, it } from "vite-plus/test";

import { createKey, hashKey, isKey } from "./keyFormat";

const RANDOM_PART = "A-b_4A-b_4A-b_4A-b_4A-b_4A-b_4A-b_4A-b_4";

describe("createKey", () => {
  it("creates a key that isKey accepts, with its hash and last four characters", () => {
    const { keyHash, lastFour, plaintext } = createKey();

    expect(isKey(plaintext)).toBe(true);
    expect(keyHash).toStrictEqual(hashKey(plaintext));
    expect(lastFour).toMatch(/^.{4}$/);
    expect(plaintext.endsWith(lastFour)).toBe(true);
  });

  it("creates a different key every time", () => {
    expect(createKey().plaintext).not.toBe(createKey().plaintext);
  });
});

describe("hashKey", () => {
  it("is SHA-256", () => {
    expect(hashKey("abc").toString("hex")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("isKey", () => {
  it("accepts 43 base64url characters after the prefix", () => {
    expect(isKey(`th_sk_${RANDOM_PART}xyz`)).toBe(true);
  });

  it.each([
    `th_pk_${RANDOM_PART}xyz`,
    `th_sk_${RANDOM_PART}xy`,
    `th_sk_${RANDOM_PART}xyz0`,
    `th_sk_${RANDOM_PART}xyz\n`
  ])("refuses %j", (value) => {
    expect(isKey(value)).toBe(false);
  });
});
