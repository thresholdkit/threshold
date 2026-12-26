// A login for a server, and a database that the setup prepared for it.
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { setupInstance } from "@thresholdkit/setup";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "vite-plus/test";

import { composition } from "./composition";

type ActivityTable = { usename: string; wait_event_type: string | null; xact_start: Date | null };

// What a login is doing in transactions, as PostgreSQL sees it.
export const transactionsOf = async ({ db, user }: { db: TestDatabase["db"]; user: string }) =>
  db
    .withTables<{ pg_stat_activity: ActivityTable }>()
    .selectFrom("pg_stat_activity")
    .select("wait_event_type as waitEventType")
    .where("usename", "=", user)
    .where("xact_start", "is not", null)
    .execute();

// It has no right on any table, and is dropped after the fixtures that use it are done, so they close what they open.
const itWithServerLogin = itWithDatabase.extend<{ serverLogin: TestDatabase["connection"] }>({
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

export type Instance = { connection: TestDatabase["connection"]; ownerKey: string };

export const itWithOwnedInstance = itWithServerLogin.extend<{ instance: Instance }>({
  instance: async ({ database, serverLogin }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "instance-"));
    const keyFile = join(directory, "owner.key");

    try {
      const result = await setupInstance({
        composition,
        db: database.db,
        keyFile,
        report: () => undefined,
        serverLogin: serverLogin.user
      });

      assert(result.ok);
      await use({ connection: serverLogin, ownerKey: await readFile(keyFile, "utf8") });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
});
