// A migrated database with a first owner, and the login of a server on it.
import { composition } from "@thresholdkit/community";
import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { bootstrapOwner, GATEWAY_SCHEMA } from "@thresholdkit/gateway";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable, ok } from "@thresholdkit/utilities";
import { assert } from "vite-plus/test";

type ActivityTable = { usename: string; wait_event_type: Nullable<string>; xact_start: Nullable<Date> };

// What a login is doing in transactions, as PostgreSQL sees it.
export const transactionsOf = async ({ db, user }: { db: TestDatabase["db"]; user: string }) =>
  db
    .withTables<{ pg_stat_activity: ActivityTable }>()
    .selectFrom("pg_stat_activity")
    .select("wait_event_type as waitEventType")
    .where("usename", "=", user)
    .where("xact_start", "is not", null)
    .execute();

export type Instance = { connection: TestDatabase["connection"]; ownerKey: string };

// The login is dropped after the fixtures that use it are done, so they close what they open first.
export const itWithOwnedInstance = itWithDatabase.extend<{ instance: Instance }>({
  instance: async ({ database }, use) => {
    const prepared = await prepareStorage({
      components: composition.tracks,
      db: database.db,
      mode: reconcileModes.apply,
      scoping: composition.tenancy.scoping
    });

    assert(prepared.ok);

    await withServerLogin({
      database,
      schemas: [ENGINE_SCHEMA, GATEWAY_SCHEMA],
      work: async ({ connection }) => {
        const delivered: string[] = [];
        await bootstrapOwner({
          db: database.db,
          deliver: async (key) => {
            delivered.push(key);

            return ok();
          },
          seedKeyHash: null
        });
        const [ownerKey] = delivered;

        assert(ownerKey);
        await use({ connection, ownerKey });
      }
    });
  }
});
