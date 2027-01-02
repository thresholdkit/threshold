import type { ApplyCommand } from "@thresholdkit/engine";
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { composition } from "@thresholdkit/community";
import { hashValue } from "@thresholdkit/migration-protocol";
import { createPool } from "@thresholdkit/postgres";
import { createThreshold } from "@thresholdkit/server";
import { readConfig, readSecrets, settingNames } from "@thresholdkit/settings";
import { assert } from "vite-plus/test";

const CHECKSUM_LENGTH = 64;
const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

// Adds to each operation the hash that it is sent with.
const withHashes = async <Entry extends { op: unknown }>(entries: ReadonlyArray<Entry>) =>
  Promise.all(entries.map(async (entry) => ({ ...entry, hash: await hashValue(entry.op) })));

// One operation that creates a grant. A key can be created once, so each migration of an instance needs its own.
export const createGrantOps = async (key: string) =>
  (await withHashes([
    { id: 1, op: { definition: "grant", key, op: "create", spec: { type: "boolean" } }, path: `grant:${key}` } as const
  ])) satisfies ApplyCommand["request"]["files"][number]["ops"];

export const applyRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "a".repeat(CHECKSUM_LENGTH),
      migration: "001-first",
      ops: await createGrantOps("sso")
    }
  ]
} as const satisfies ApplyCommand["request"];

export const createHistoryDays = {
  definition: "grant",
  description: "How far back the history goes",
  key: "history-days",
  op: "create",
  spec: { max: 90, type: "number", valueType: "integer" }
} as const satisfies ApplyCommand["request"]["files"][number]["ops"][number]["op"];

// One migration with these operations, numbered in order. A later migration of an instance names the version it expects.
export const applyRequestOf = async ({
  expectedHeadVersion = applyRequest.expectedHeadVersion,
  migration = applyRequest.files[0].migration,
  ops
}: {
  expectedHeadVersion?: ApplyCommand["request"]["expectedHeadVersion"];
  migration?: string;
  ops: ReadonlyArray<unknown>;
}) => ({
  ...applyRequest,
  expectedHeadVersion,
  files: [
    {
      ...applyRequest.files[0],
      migration,
      ops: await withHashes(ops.map((op, index) => ({ id: index + 1, op, path: "grant:x" })))
    }
  ]
});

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

  const read = await readSecrets({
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
