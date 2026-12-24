import { prepareStorage } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { expect } from "vite-plus/test";

import { GATEWAY_SCHEMA } from "./gatewaySchema";
import { gatewayTrack } from "./gatewayTrack";

// Tables that a test creates for itself are in here.
const PUBLIC_SCHEMA = "public";

// The gateway tables are migrated by their owner, and `server` is the same database through a login that does not own
// them, as a server has: row level security applies to it. Fixtures go through `database`, the code under test through
// `server`.
export const createItWithServer = <Prepared>(
  prepare: (databases: { database: TestDatabase; server: TestDatabase }) => Promise<Prepared>
) =>
  itWithDatabase
    .extend<{ server: TestDatabase }>({
      server: async ({ database }, use) => {
        expect(
          await prepareStorage({ components: [gatewayTrack], db: database.db, mode: "apply", scoping: null })
        ).toMatchObject({ ok: true });
        await withServerLogin({ database, schemas: [GATEWAY_SCHEMA, PUBLIC_SCHEMA], work: use });
      }
    })
    .extend("prepared", { auto: true }, async ({ database, server }) => prepare({ database, server }));
