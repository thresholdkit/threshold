import type { ApplyCommand } from "@thresholdkit/engine";
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { createPool } from "@thresholdkit/postgres";

const CHECKSUM_LENGTH = 64;
const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

export const applyRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "a".repeat(CHECKSUM_LENGTH),
      migration: "001-first",
      ops: [{ id: 1, op: { definition: "namespace", op: "create" }, path: "items/alpha" }]
    }
  ]
} as const satisfies ApplyCommand["request"];

// The caller ends the pool.
export const createTestPool = ({ database, host, password, port, user }: TestDatabase["connection"]) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits,
    password: async () => password
  });

  pool.on("error", () => undefined);

  return pool;
};
