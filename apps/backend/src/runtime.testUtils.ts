import type { ApplyCommand } from "@thresholdkit/engine";
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { composition } from "@thresholdkit/community";
import { createPool } from "@thresholdkit/postgres";
import { createThreshold } from "@thresholdkit/server";
import { createSecrets, readConfig, settingNames } from "@thresholdkit/settings";
import { assert } from "vite-plus/test";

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

// The app's instance, from settings as an operator gives them. The caller closes it.
export const startTestThreshold = async ({ database, host, password, port, user }: TestDatabase["connection"]) => {
  const settings = readConfig([
    {
      [settingNames.databasePassword]: password,
      [settingNames.databaseUrl]: `postgres://${user}@${host}:${port}/${database}`
    }
  ]);

  assert(settings.ok);

  const read = await createSecrets({
    locations: { [settingNames.databasePassword]: settings.config.database.password },
    onReadError: () => undefined
  });

  assert(read.ok);

  return createThreshold({
    composition,
    config: settings.config,
    onPoolError: () => undefined,
    secrets: read.secrets
  });
};
