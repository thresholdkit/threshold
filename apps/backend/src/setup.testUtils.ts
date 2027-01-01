// A login for a server, and a database that the setup prepared for it.
import { composition } from "@thresholdkit/community";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { ownerPolicies, setupInstance } from "@thresholdkit/setup-kit";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "vite-plus/test";

// It has no right on any table, and is dropped after the fixtures that use it are done, so they close what they open.
const itWithServerLogin = itWithDatabase.extend<{ serverLogin: TestDatabase["connection"] }>({
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

export type Instance = { connection: TestDatabase["connection"]; ownerKey: string };

export const itWithPreparedInstance = itWithServerLogin.extend<{ instance: Instance }>({
  instance: async ({ database, serverLogin }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "instance-"));
    const keyFile = join(directory, "owner.key");

    try {
      const result = await setupInstance({
        composition,
        db: database.db,
        keyFile,
        ownerPolicy: ownerPolicies.onStart,
        report: () => undefined,
        seedKeyHash: null,
        serverLogin: serverLogin.user
      });

      assert(result.ok);
      await use({ connection: serverLogin, ownerKey: await readFile(keyFile, "utf8") });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
});
