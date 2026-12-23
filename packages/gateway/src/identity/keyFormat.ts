import { createHash, randomBytes } from "node:crypto";

const KEY_PREFIX = "th_sk_";
const KEY_BYTES = 32;
// The length of what `hashKey` returns.
export const KEY_HASH_BYTES = 32;
const SHOWN_CHARACTERS = 4;
const KEY_PATTERN = /^th_sk_[\w-]{43}$/;

export const hashKey = (plaintext: string) => createHash("sha256").update(plaintext).digest();

export const createKey = () => {
  const plaintext = `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString("base64url")}`;

  return { keyHash: hashKey(plaintext), lastFour: plaintext.slice(-SHOWN_CHARACTERS), plaintext };
};

export const isKey = (value: string) => KEY_PATTERN.test(value);
