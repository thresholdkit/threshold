import { hashValue } from "@thresholdkit/migration-protocol";

// Adds to each operation the hash that it is sent with.
export const withHashes = async <Entry extends { op: object }>(entries: ReadonlyArray<Entry>) =>
  Promise.all(entries.map(async (entry) => ({ ...entry, hash: await hashValue(entry.op) })));
