// Where the hash of the seed key comes from, and what is refused without repeating it.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it as base } from "vite-plus/test";

import { defineSecretLocation } from "./defineSecretLocation";
import { fileStorage } from "./secretStorages";
import { readSeedKeyHash, readSeedKeyLocation } from "./seedKeyHash";
import { settingNames } from "./settingNames";

const HASH = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOT_HEX = "z".repeat(HASH.length);
const TOO_SHORT = HASH.slice(1);

const it = base.extend<{ hashFile: string }>({
  // oxlint-disable-next-line no-empty-pattern
  hashFile: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "seed-"));

    try {
      await use(join(directory, "seed.hash"));
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
});

const fromFile = (path: string) =>
  defineSecretLocation({ place: path, setting: settingNames.seedKeyHashFile, storage: fileStorage });

describe("the hash of a seed key", () => {
  it("is refused by name when one source gives it and its file", () => {
    const result = readSeedKeyLocation(
      [{ [settingNames.seedKeyHash]: HASH, [settingNames.seedKeyHashFile]: "/run/seed" }],
      { sourceNames: [".env"] }
    );

    expect(result).toStrictEqual({
      ok: false,
      problems: [
        {
          message: "set the hash in exactly one of SEED_KEY_HASH, SEED_KEY_HASH_FILE (from .env)",
          setting: "SEED_KEY_HASH"
        }
      ]
    });
  });

  it("in a file that is not there is refused with the name of the setting", async ({ hashFile }) => {
    const result = await readSeedKeyHash(fromFile(hashFile));

    expect(result).toMatchObject({ ok: false, problem: { setting: "SEED_KEY_HASH_FILE" } });
  });

  it("in an empty file is refused with the name of the setting", async ({ hashFile }) => {
    await writeFile(hashFile, "");

    const result = await readSeedKeyHash(fromFile(hashFile));

    expect(result).toStrictEqual({
      ok: false,
      problem: { message: `${hashFile} is empty`, setting: "SEED_KEY_HASH_FILE" }
    });
  });

  it.for([
    { content: TOO_SHORT, what: "too short" },
    { content: NOT_HEX, what: "not hex" }
  ])("in a file is refused when it is $what, and not repeated", async ({ content }, { hashFile }) => {
    await writeFile(hashFile, content);

    const result = await readSeedKeyHash(fromFile(hashFile));

    expect(result).toStrictEqual({
      ok: false,
      problem: { message: "must be the SHA-256 of a key, as 64 hex digits", setting: "SEED_KEY_HASH_FILE" }
    });
  });
});
