// Only a server shows the app's tenancy, the real storage and the engine working together.
import { type ApplyCommand, ENGINE_SCHEMA, catalogCommands, defineEngine, engineTrack } from "@thresholdkit/engine";
import { GATEWAY_SCHEMA } from "@thresholdkit/gateway";
import {
  type RuntimePool,
  createTenantStorage,
  instanceGate,
  prepareStorage,
  reconcileModes,
  storageRefusals
} from "@thresholdkit/postgres";
import { createItWithServerLogin, itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

import { applyRequest, createTestPool } from "./runtime.testUtils";
import { tenancy } from "./tenancy";
import { tracks } from "./tracks";

const CHECKSUM_LENGTH = 64;

const collect = async <Message>(messages: AsyncIterable<Message>) => {
  const received: Message[] = [];

  for await (const message of messages) {
    received.push(message);
  }

  return received;
};

const itWithEngineLogin = createItWithServerLogin({
  prepare: async ({ db }) => {
    const prepared = await prepareStorage({
      components: tracks,
      db,
      mode: reconcileModes.apply,
      scoping: tenancy.scoping
    });

    expect(prepared.ok).toBe(true);
  },
  schemas: [ENGINE_SCHEMA]
}).extend<{ pool: RuntimePool }>({
  pool: async ({ server }, use) => {
    const pool = createTestPool(server.connection);

    await use(pool);
    await pool.end();
  }
});

describe("the engine runtime through the backend tenancy", () => {
  itWithEngineLogin(
    "applies a migration, reads its ledger and restarts in check mode",
    async ({ database: { db }, pool }) => {
      const storage = createTenantStorage({ binding: tenancy.binding, pool, schema: ENGINE_SCHEMA });
      const { engine, issue } = defineEngine({ instanceGate, storage });
      const messages = await collect(
        engine.apply({
          call: issue({
            actor: "actor",
            command: { request: applyRequest, type: catalogCommands.apply } satisfies ApplyCommand,
            requestId: "request",
            tenant: null
          }),
          guard: { recheck: async () => true },
          signal: new AbortController().signal
        })
      );

      expect(messages.at(-1)).toMatchObject({ type: "done" });

      const ledger = await engine.run(
        issue({ actor: "actor", command: { type: catalogCommands.ledger }, requestId: "request", tenant: null })
      );

      expect(ledger).toMatchObject({
        ledger: [{ catalogVersion: 1, checksum: "a".repeat(CHECKSUM_LENGTH), name: "001-first" }],
        ok: true
      });

      const restarted = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.check,
        scoping: tenancy.scoping
      });

      expect(restarted.ok).toBe(true);
    }
  );
});

// Needs a real database: the ledger tables, the gateway's seeded rows and the check-mode refusal are read from and
// written to Postgres catalogs and tables, which mocks cannot show. The gateway's own constraints are tested in that package.
describe("the backend tracks against PostgreSQL", () => {
  itWithDatabase(
    "records both tracks, seeds the gateway roles and restarts in check mode",
    async ({ database: { db } }) => {
      const applied = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.apply,
        scoping: tenancy.scoping
      });

      expect(applied.ok).toBe(true);

      const restarted = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.check,
        scoping: tenancy.scoping
      });

      expect(restarted).toMatchObject({
        ok: true,
        state: "current",
        tracks: [
          { known: true, state: "current", track: "engine" },
          { known: true, state: "current", track: "gateway" }
        ]
      });

      const { roleNames } = await db
        .withTables<{ roles: { name: string } }>()
        .withSchema(GATEWAY_SCHEMA)
        .selectNoFrom((eb) =>
          eb.fn<string[]>("array", [eb.selectFrom("roles").select("name").orderBy("name")]).as("roleNames")
        )
        .executeTakeFirstOrThrow();

      expect(roleNames).toStrictEqual(["admin", "migrator", "viewer"]);
    }
  );

  itWithDatabase(
    "refuses check mode on a database that only the engine track prepared",
    async ({ database: { db } }) => {
      const engineOnly = await prepareStorage({
        components: [engineTrack],
        db,
        mode: reconcileModes.apply,
        scoping: tenancy.scoping
      });

      expect(engineOnly.ok).toBe(true);

      const checked = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.check,
        scoping: tenancy.scoping
      });

      expect(checked).toMatchObject({ code: storageRefusals.migrationsPending, ok: false, tracks: ["gateway"] });
    }
  );
});
