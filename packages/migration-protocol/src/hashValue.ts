const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Both sides of an apply must write the same text for the same value, so the order in which keys were set cannot count.
const sortKeys = (_key: string, value: unknown) =>
  isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((key) => [key, value[key]])
      )
    : value;

// SHA-256, as lowercase hex, of the value as JSON with the keys sorted at every depth. Web Crypto, and not
// `node:crypto`, so that the package also loads outside Node.js.
export const hashValue = async (value: unknown): Promise<string> => {
  const text = JSON.stringify(value, sortKeys);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));

  return new Uint8Array(digest).toHex();
};
