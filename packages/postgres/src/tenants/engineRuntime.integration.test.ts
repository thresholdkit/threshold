// Only a server shows that an abort removes rows already written and that a retry sees the committed ledger.
import { type ApplyCommand, type EngineDB, catalogCommands, defineEngine, engineTrack } from "@thresholdkit/engine";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { instanceGate } from "../locks/instanceGate";
import { prepareStorage } from "../tracks/prepareStorage";
import { createTenantStorage } from "./createTenantStorage";
import { reconcileModes } from "./storageHooks";
import { passthroughBinding } from "./storageHooks.testUtils";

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

const setUp = async ({
  connection: { database, host, password, port, user },
  db
}: Parameters<Parameters<typeof withTestDatabase>[0]>[0]) => {
  await prepareStorage({ components: [engineTrack], db, mode: reconcileModes.apply, scoping: null });

  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits,
    password: async () => password
  });

  pool.on("error", () => undefined);

  const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: "engine" });
  const { engine, issue } = defineEngine({ instanceGate, storage });
  const engineDb = db.withSchema("engine").withTables<EngineDB>();
  const applyCall = () =>
    issue({
      actor: "actor",
      command: { request, type: catalogCommands.apply } satisfies ApplyCommand,
      requestId: "request",
      tenant: null
    });
  const readLedger = async () => {
    const result = await engine.run(
      issue({ actor: "actor", command: { type: catalogCommands.ledger }, requestId: "request", tenant: null })
    );

    return result.ok ? result.ledger : null;
  };
  const countRows = async () => {
    const { count } = await engineDb
      .selectFrom("catalog_versions")
      .select(({ fn }) => fn.countAll<string>().as("count"))
      .executeTakeFirstOrThrow();

    return Number(count);
  };

  return { applyCall, countRows, engine, pool, readLedger };
};

describe("the engine runtime against Postgres", () => {
  it("an abort mid-apply rolls back and writes no ledger row", async () => {
    await withTestDatabase(async (database) => {
      const { applyCall, countRows, engine, pool, readLedger } = await setUp(database);

      try {
        const controller = new AbortController();
        const aborting = {
          recheck: async () => {
            controller.abort();

            return true;
          }
        };

        const aborted = await collect(engine.apply({ call: applyCall(), guard: aborting, signal: controller.signal }));

        expect(aborted.map(({ type }) => type)).not.toContain("done");
        expect(await readLedger()).toStrictEqual([]);
        expect(await countRows()).toBe(0);

        const retried = await collect(
          engine.apply({
            call: applyCall(),
            guard: { recheck: async () => true },
            signal: new AbortController().signal
          })
        );

        expect(retried.at(-1)).toMatchObject({ after: 1, before: null, type: "done" });
      } finally {
        await pool.end();
      }
    });
  });

  it("a retry after a lost done answers alreadyApplied", async () => {
    await withTestDatabase(async (database) => {
      const { applyCall, engine, pool, readLedger } = await setUp(database);

      try {
        const guard = { recheck: async () => true };

        await collect(engine.apply({ call: applyCall(), guard, signal: new AbortController().signal }));

        const retried = await collect(engine.apply({ call: applyCall(), guard, signal: new AbortController().signal }));

        expect(retried).toStrictEqual([
          { code: "alreadyApplied", detail: `Migration ${MIGRATION} is already applied`, type: "error" }
        ]);
        expect(await readLedger()).toStrictEqual([{ catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION }]);
      } finally {
        await pool.end();
      }
    });
  });
});
