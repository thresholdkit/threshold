import { createHash, randomBytes } from "node:crypto";

const KEY_BYTES = 32;

// A seed key as an operator makes one for a Threshold instance, and its hash as the settings take it.
export const createSeedKey = () => {
  const key = `th_sk_${randomBytes(KEY_BYTES).toString("base64url")}`;

  return { hash: createHash("sha256").update(key).digest("hex"), key };
};
