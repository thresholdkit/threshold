// Only a server shows the app's tenancy, the real storage and the engine working together.
import { type ApplyCommand, catalogCommands, defineEngine, engineTrack } from "@thresholdkit/engine";
import {
  createPool,
  createTenantStorage,
  instanceGate,
  prepareStorage,
  reconcileModes,
  storageRefusals
} from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { tenancy } from "./tenancy";
import { tracks } from "./tracks";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const MIGRATION = "001-first";
const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

const request = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: CHECKSUM,
      migration: MIGRATION,
      ops: [{ id: 1, op: { definition: "namespace", op: "create" }, path: "items/alpha" }]
    }
  ]
} as const satisfies ApplyCommand["request"];

const collect = async <Message>(messages: AsyncIterable<Message>) => {
  const received: Message[] = [];

  for await (const message of messages) {
    received.push(message);
  }

  return received;
};

describe("the engine runtime through the backend tenancy", () => {
  it("applies a migration, reads its ledger and restarts in check mode", async () => {
    await withTestDatabase(async ({ connection: { database, host, password, port, user }, db }) => {
      const prepared = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.apply,
        scoping: tenancy.scoping
      });

      expect(prepared.ok).toBe(true);

      const pool = createPool({
        connection: { database, host, port, ssl: false, user },
        limits,
        password: async () => password
      });

      pool.on("error", () => undefined);

      try {
        const storage = createTenantStorage({ binding: tenancy.binding, pool, schema: "engine" });
        const { engine, issue } = defineEngine({ instanceGate, storage });
        const messages = await collect(
          engine.apply({
            call: issue({
              actor: "actor",
              command: { request, type: catalogCommands.apply } satisfies ApplyCommand,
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
          ledger: [{ catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION }],
          ok: true
        });

        const restarted = await prepareStorage({
          components: tracks,
          db,
          mode: reconcileModes.check,
          scoping: tenancy.scoping
        });

        expect(restarted.ok).toBe(true);
      } finally {
        await pool.end();
      }
    });
  });
});

// Needs a real database: the ledger tables, the gateway's seeded rows and the check-mode refusal are read from and
// written to Postgres catalogs and tables, which mocks cannot show. The gateway's own constraints are tested in that package.
describe("the backend tracks against PostgreSQL", () => {
  it("records both tracks, seeds the gateway roles and restarts in check mode", async () => {
    await withTestDatabase(async ({ db }) => {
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

      const roles = await db
        .withTables<{ roles: { name: string } }>()
        .withSchema("gateway")
        .selectFrom("roles")
        .select("name")
        .orderBy("name")
        .execute();

      expect(roles.map(({ name }) => name)).toStrictEqual(["admin", "migrator", "viewer"]);
    });
  });

  it("refuses check mode on a database that only the engine track prepared", async () => {
    await withTestDatabase(async ({ db }) => {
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
    });
  });
});
