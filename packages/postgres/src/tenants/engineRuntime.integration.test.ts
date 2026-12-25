// Only a server shows that an abort removes rows already written, that a retry sees the committed ledger, what the
// catalog reads answer and which held locks refuse an apply.
import {
  type ApplyCommand,
  type EngineDB,
  ENGINE_SCHEMA,
  catalogCommands,
  defineEngine,
  engineTrack
} from "@thresholdkit/engine";
import { type TestDatabase } from "@thresholdkit/postgres-testkit";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { createPool } from "../connections/pools";
import { tryTransactionLock } from "../locks/advisoryLocks";
import { catalogLockKey, instanceGateLockKey } from "../locks/constantLockKeys";
import { instanceGate } from "../locks/instanceGate";
import { prepareStorage } from "../tracks/prepareStorage";
import { createTenantStorage } from "./createTenantStorage";
import { reconcileModes } from "./storageHooks";
import { passthroughBinding } from "./storageHooks.testUtils";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const MIGRATION = "001-first";
const MISSING_VERSION = 7;
// The lowest and highest numbers the version column holds, one past each, and a fraction.
const HIGHEST_STORABLE = 2_147_483_647;
const ABOVE_STORABLE = 2_147_483_648;
const BELOW_STORABLE = -2_147_483_649;
const FRACTION = 1.5;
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

const itWithEngineTrack = createItWithDatabase(({ db }) =>
  prepareStorage({ components: [engineTrack], db, mode: reconcileModes.apply, scoping: null })
);

const setUp = async ({ connection: { database, host, password, port, user }, db }: TestDatabase) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits,
    password: async () => password
  });

  pool.on("error", () => undefined);

  const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
  const { engine, issue } = defineEngine({ instanceGate, storage });
  const engineDb = db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>();
  const applyCall = () =>
    issue({
      actor: "actor",
      command: { request, type: catalogCommands.apply } satisfies ApplyCommand,
      requestId: "request",
      tenant: null
    });
  const read = (version: Nullable<number>) =>
    engine.run(
      issue({ actor: "actor", command: { type: catalogCommands.read, version }, requestId: "request", tenant: null })
    );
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

  return { applyCall, countRows, engine, engineDb, issue, pool, read, readLedger };
};

describe("the engine runtime against Postgres", () => {
  itWithEngineTrack("an abort mid-apply rolls back and writes no ledger row", async ({ database }) => {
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

  itWithEngineTrack("a retry after a lost done answers alreadyApplied", async ({ database }) => {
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

  itWithEngineTrack("reads the catalog's versions, and the ledger in their order", async ({ database }) => {
    const { applyCall, engine, engineDb, issue, pool, read, readLedger } = await setUp(database);
    const emptyModel = { grants: {}, limits: {}, namespaces: {}, plans: {} };
    const notFound = { code: "versionNotFound", message: "The catalog version was not found", ok: false };

    try {
      const guard = { recheck: async () => true };
      const { signal } = new AbortController();

      expect(await read(null)).toStrictEqual({ catalog: { ...emptyModel, version: null }, ok: true });
      expect(await read(1)).toStrictEqual(notFound);

      await collect(engine.apply({ call: applyCall(), guard, signal }));
      const second = issue({
        actor: "actor",
        command: {
          request: {
            ...request,
            expectedHeadVersion: 1,
            files: [{ checksum: CHECKSUM, migration: "002-second", ops: [] }]
          },
          type: catalogCommands.apply
        } satisfies ApplyCommand,
        requestId: "request",
        tenant: null
      });
      await collect(engine.apply({ call: second, guard, signal }));
      // Writes the first row anew, so the table no longer holds the rows in version order.
      await engineDb.updateTable("catalog_versions").set({ checksum: CHECKSUM }).where("version", "=", 1).execute();

      expect(await read(null)).toStrictEqual({ catalog: { ...emptyModel, version: 2 }, ok: true });
      expect(await read(1)).toStrictEqual({ catalog: { ...emptyModel, version: 1 }, ok: true });
      expect(await read(MISSING_VERSION)).toStrictEqual(notFound);
      expect(await readLedger()).toStrictEqual([
        { catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION },
        { catalogVersion: 2, checksum: CHECKSUM, name: "002-second" }
      ]);
    } finally {
      await pool.end();
    }
  });

  itWithEngineTrack.for([
    0,
    HIGHEST_STORABLE,
    ABOVE_STORABLE,
    BELOW_STORABLE,
    FRACTION,
    Number.NaN,
    Number.POSITIVE_INFINITY
  ])("answers versionNotFound for version %s", async (version, { database }) => {
    const { pool, read } = await setUp(database);

    try {
      expect(await read(version)).toStrictEqual({
        code: "versionNotFound",
        message: "The catalog version was not found",
        ok: false
      });
    } finally {
      await pool.end();
    }
  });

  itWithEngineTrack("an apply is refused while a restore or another apply holds its lock", async ({ database }) => {
    const { applyCall, engine, pool, readLedger } = await setUp(database);
    const applyWhileHeld = async (key: typeof catalogLockKey) => {
      const holder = await database.db.startTransaction().execute();

      try {
        await tryTransactionLock({ key, mode: "exclusive", tx: holder });

        return await collect(
          engine.apply({
            call: applyCall(),
            guard: { recheck: async () => true },
            signal: new AbortController().signal
          })
        );
      } finally {
        await holder.rollback().execute();
      }
    };

    try {
      expect(await applyWhileHeld(instanceGateLockKey)).toStrictEqual([
        { code: "inProgress", detail: "A restore is running; retry shortly", type: "error" }
      ]);
      expect(await applyWhileHeld(catalogLockKey)).toStrictEqual([
        { code: "inProgress", detail: "Another migration is running", type: "error" }
      ]);
      expect(await readLedger()).toStrictEqual([]);
    } finally {
      await pool.end();
    }
  });
});
