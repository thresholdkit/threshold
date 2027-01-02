// Only a server shows what an apply leaves behind: that an abort removes rows already written, that a retry sees the
// committed ledger, what the catalog reads answer, and what two applies, a held lock or a lost connection do.
import { type ApplyCommand, type EngineDB, ENGINE_SCHEMA, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { type TestDatabase } from "@thresholdkit/postgres-testkit";
import { type Nullable } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { type createPool } from "../connections/pools";
import { tryTransactionLock } from "../locks/advisoryLocks";
import { catalogLockKey, instanceGateLockKey } from "../locks/constantLockKeys";
import { instanceGate } from "../locks/instanceGate";
import { createEnginePool, itWithEngine } from "../testing/engineDatabase.testUtils";
import { NO_AGREEMENT, agreeOn } from "./agreeOn.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";
import { withHashes } from "./withHashes.testUtils";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const MIGRATION = "001-first";
const SECOND_MIGRATION = "002-second";
const THIRD_MIGRATION = "003-third";
const MISSING_VERSION = 7;
// The lowest and highest numbers the version column holds, one past each, and a fraction.
const HIGHEST_STORABLE = 2_147_483_647;
const ABOVE_STORABLE = 2_147_483_648;
const BELOW_STORABLE = -2_147_483_649;
const FRACTION = 1.5;
const SHORT_CONNECTION_TIMEOUT_MS = 500;
const TERMINATE_TIMEOUT_MS = 5000;

const emptyModel = { grants: {}, limits: {}, namespaces: {}, plans: {} };
const notFound = { code: "version_not_found", message: "The catalog version was not found", ok: false };
const busy = { code: "in_progress", detail: "Another migration is running", type: "error" };

const fileOf = async (migration: string): Promise<ApplyCommand["request"]["files"][number]> => ({
  checksum: CHECKSUM,
  migration,
  // A key can be created once, so each migration creates its own.
  ops: await withHashes([
    {
      id: 1,
      op: { definition: "grant", key: migration, op: "create", spec: { type: "boolean" } } as const,
      path: `grant:${migration}`
    }
  ])
});

// Without an agreement of its own: the apply of the runtime gets one.
const requestOf = async ({
  expectedHeadVersion = null,
  migration = MIGRATION
}: { expectedHeadVersion?: Nullable<number>; migration?: string } = {}): Promise<
  Extract<ApplyCommand["request"], { dryRun: false }>
> => ({
  dryRun: false,
  expectedHeadVersion,
  files: [{ ...(await fileOf(migration)), agreement: NO_AGREEMENT }]
});

const dryRunOf = async ({ expectedHeadVersion, migrations }: { expectedHeadVersion: number; migrations: string[] }) =>
  ({
    dryRun: true,
    expectedHeadVersion,
    files: await Promise.all(migrations.map(fileOf))
  }) satisfies ApplyCommand["request"];

const allow = async () => true;

// Messages go into `received` as they arrive, so a test still has them when the iterator throws.
const collect = async <Message>(messages: AsyncIterable<Message>, received: Message[] = []) => {
  for await (const message of messages) {
    received.push(message);
  }

  return received;
};

// An apply asks twice: before it reads or sends anything, which these tests allow, and before its commit, which `recheck` answers.
const guardOf = (recheck: () => Promise<boolean>) => {
  let asked = false;

  return {
    recheck: async () => {
      if (asked) {
        return recheck();
      }

      asked = true;

      return true;
    }
  };
};

const createRuntime = (pool: ReturnType<typeof createPool>) => {
  const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
  const { engine, issue } = defineEngine({ instanceGate, storage });
  const caller = { actor: "actor", requestId: "request", tenant: null };
  const execute = ({
    recheck = allow,
    request,
    signal = new AbortController().signal
  }: {
    recheck?: () => Promise<boolean>;
    request: ApplyCommand["request"];
    signal?: AbortSignal;
  }) =>
    engine.apply({
      call: issue({ ...caller, command: { request, type: catalogCommands.apply } satisfies ApplyCommand }),
      guard: guardOf(recheck),
      signal
    });
  // A real request is executed as a dry run agrees to it, or as it stands where the dry run refuses it.
  const apply = async function* apply({
    recheck = allow,
    request,
    signal = new AbortController().signal
  }: {
    recheck?: () => Promise<boolean>;
    request?: ApplyCommand["request"];
    signal?: AbortSignal;
  } = {}) {
    const given = request ?? (await requestOf());

    if (given.dryRun) {
      yield* execute({ recheck, request: given, signal });

      return;
    }

    const { agreed } = await agreeOn({ request: given, run: (dryRun) => execute({ request: dryRun }) });

    yield* execute({ recheck, request: agreed ?? given, signal });
  };
  const read = (version: Nullable<number>) =>
    engine.run(issue({ ...caller, command: { type: catalogCommands.read, version } }));
  const readLedger = async () => {
    const result = await engine.run(issue({ ...caller, command: { type: catalogCommands.ledger } }));

    return result.ok ? result.ledger : null;
  };

  return { apply, execute, read, readLedger };
};

const itWithRuntime = itWithEngine.extend<{ runtime: ReturnType<typeof createRuntime> }>({
  runtime: async ({ pool }, use) => use(createRuntime(pool))
});

// Ends the session of the transaction that is open and idle, which is the apply's while it rechecks.
const loseOpenTransaction = async ({ db }: TestDatabase) => {
  await db
    .$extendTables<{ pg_stat_activity: { datname: string; pid: number; state: string } }>()
    .selectFrom("pg_stat_activity")
    .select((eb) =>
      // With a timeout it returns only once the backend is gone.
      eb.fn<boolean>("pg_terminate_backend", ["pid", eb.val(TERMINATE_TIMEOUT_MS)]).as("terminated")
    )
    .where((eb) => eb("datname", "=", eb.fn<string>("current_database", [])))
    .where("state", "=", "idle in transaction")
    .execute();
};

describe("an apply against Postgres", () => {
  itWithRuntime("an abort mid-apply rolls back and writes no ledger row", async ({ runtime }) => {
    const controller = new AbortController();
    const aborted = await collect(
      runtime.apply({
        recheck: async () => {
          controller.abort();

          return true;
        },
        signal: controller.signal
      })
    );

    expect(aborted.map(({ type }) => type)).not.toContain("done");
    expect(await runtime.readLedger()).toStrictEqual([]);

    const retried = await collect(runtime.apply());

    expect(retried.at(-1)).toMatchObject({ after: 1, before: null, type: "done" });
  });

  itWithRuntime("a retry after a lost done answers already_applied", async ({ runtime }) => {
    await collect(runtime.apply());

    const retried = await collect(runtime.apply());

    expect(retried).toStrictEqual([
      { code: "already_applied", detail: `Migration ${MIGRATION} is already applied`, type: "error" }
    ]);
    expect(await runtime.readLedger()).toStrictEqual([{ catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION }]);
  });

  itWithRuntime("two applies of one migration at the same time record it once", async ({ runtime, signal }) => {
    const rechecking = Promise.withResolvers<void>();
    const release = Promise.withResolvers<boolean>();
    // Without a lock the second apply waits for the first one's row. The timeout then lets both end.
    signal.addEventListener("abort", () => release.resolve(true));
    const first = collect(
      runtime.apply({
        recheck: () => {
          rechecking.resolve();

          return release.promise;
        }
      })
    );

    await rechecking.promise;

    const second = await collect(runtime.apply());

    release.resolve(true);

    const recorded = await first;

    expect(second).toStrictEqual([busy]);
    expect(recorded.at(-1)).toMatchObject({ after: 1, type: "done" });
    expect(await runtime.readLedger()).toStrictEqual([{ catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION }]);
  });

  itWithRuntime.for([
    {
      files: "every file is accepted",
      migrations: [SECOND_MIGRATION, THIRD_MIGRATION],
      outcome: [
        { type: "ready" },
        { type: "result" },
        { type: "done" },
        { type: "ready" },
        { type: "result" },
        { type: "done" }
      ]
    },
    {
      files: "the second file is refused",
      migrations: [SECOND_MIGRATION, SECOND_MIGRATION],
      outcome: [{ type: "ready" }, { type: "result" }, { type: "done" }, { code: "already_applied", type: "error" }]
    }
  ])("a dry run records nothing when $files", async ({ migrations, outcome }, { runtime }) => {
    await collect(runtime.apply());

    const messages = await collect(runtime.apply({ request: await dryRunOf({ expectedHeadVersion: 1, migrations }) }));

    expect(messages).toMatchObject(outcome);
    expect(await runtime.readLedger()).toStrictEqual([{ catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION }]);

    const applied = await collect(
      runtime.apply({ request: await requestOf({ expectedHeadVersion: 1, migration: SECOND_MIGRATION }) })
    );

    expect(applied.at(-1)).toMatchObject({ after: 2, type: "done" });
  });

  itWithRuntime("an apply whose permission ended meanwhile records nothing", async ({ runtime }) => {
    const refused = await collect(runtime.apply({ recheck: async () => false }));

    expect(refused.map(({ type }) => type)).toStrictEqual(["ready", "result", "error"]);
    expect(refused.at(-1)).toMatchObject({ code: "unauthorized" });
    expect(await runtime.readLedger()).toStrictEqual([]);

    const allowed = await collect(runtime.apply());

    expect(allowed.at(-1)).toMatchObject({ type: "done" });
  });

  itWithRuntime("an apply whose permission check fails records nothing", async ({ runtime }) => {
    const failure = new Error("The check failed.");
    const received: unknown[] = [];

    await expect(collect(runtime.apply({ recheck: () => Promise.reject(failure) }), received)).rejects.toBe(failure);
    expect(received.at(-1)).toMatchObject({ code: "internal_error" });
    expect(await runtime.readLedger()).toStrictEqual([]);
  });

  itWithRuntime(
    "a connection lost before the commit records nothing, and the same file can be applied again",
    async ({ database, runtime }) => {
      const received: unknown[] = [];
      const lost = runtime.apply({
        recheck: async () => {
          await loseOpenTransaction(database);

          return true;
        }
      });

      await expect(collect(lost, received)).rejects.toThrow(Error);
      expect(received.at(-1)).toMatchObject({ code: "internal_error" });
      expect(await runtime.readLedger()).toStrictEqual([]);

      const retried = await collect(runtime.apply());

      expect(retried.at(-1)).toMatchObject({ after: 1, type: "done" });
    }
  );

  itWithEngine("an apply that gets no connection fails, and the next one succeeds", async ({ database }) => {
    const pool = createEnginePool({ connectionTimeoutMillis: SHORT_CONNECTION_TIMEOUT_MS, database, max: 1 });
    const runtime = createRuntime(pool);

    try {
      const held = await pool.connect();
      const received: unknown[] = [];

      try {
        // The dry run would wait for the connection too, so the file goes as it stands.
        const unagreed = runtime.execute({ request: await requestOf() });

        await expect(collect(unagreed, received)).rejects.toThrow("timeout exceeded when trying to connect");
        expect(received).toMatchObject([{ code: "internal_error" }]);
      } finally {
        held.release();
      }

      const next = await collect(runtime.apply());

      expect(next.at(-1)).toMatchObject({ after: 1, type: "done" });
    } finally {
      await pool.end();
    }
  });

  itWithEngine.for([
    { detail: "A restore is running; retry shortly", holder: "a restore", key: instanceGateLockKey },
    { detail: busy.detail, holder: "another apply", key: catalogLockKey }
  ])("an apply is refused while $holder holds its lock", async ({ detail, key }, { database, pool }) => {
    const runtime = createRuntime(pool);
    const holder = await database.db.startTransaction().execute();

    try {
      await tryTransactionLock({ key, mode: "exclusive", tx: holder });

      expect(await collect(runtime.apply())).toStrictEqual([{ code: "in_progress", detail, type: "error" }]);
      expect(await runtime.readLedger()).toStrictEqual([]);
    } finally {
      await holder.rollback().execute();
    }
  });
});

describe("reading the catalog from Postgres", () => {
  itWithRuntime("an empty catalog has no version", async ({ runtime }) => {
    expect(await runtime.read(null)).toStrictEqual({ catalog: { ...emptyModel, version: null }, ok: true });
    expect(await runtime.read(1)).toStrictEqual(notFound);
  });

  itWithRuntime("reads the newest and an older version", async ({ runtime }) => {
    await collect(runtime.apply());
    await collect(runtime.apply({ request: await requestOf({ expectedHeadVersion: 1, migration: SECOND_MIGRATION }) }));

    const first = { [MIGRATION]: { type: "boolean" } };
    const second = { ...first, [SECOND_MIGRATION]: { type: "boolean" } };

    expect(await runtime.read(null)).toStrictEqual({
      catalog: { ...emptyModel, grants: second, version: 2 },
      ok: true
    });
    expect(await runtime.read(1)).toStrictEqual({ catalog: { ...emptyModel, grants: first, version: 1 }, ok: true });
    expect(await runtime.read(MISSING_VERSION)).toStrictEqual(notFound);
  });

  itWithRuntime("lists the ledger in version order", async ({ database, runtime }) => {
    await collect(runtime.apply());
    await collect(runtime.apply({ request: await requestOf({ expectedHeadVersion: 1, migration: SECOND_MIGRATION }) }));
    // Writes the first row anew, so the table no longer holds the rows in version order.
    await database.db
      .withSchema(ENGINE_SCHEMA)
      .withTables<EngineDB>()
      .updateTable("catalog_versions")
      .set({ checksum: CHECKSUM })
      .where("version", "=", 1)
      .execute();

    expect(await runtime.readLedger()).toStrictEqual([
      { catalogVersion: 1, checksum: CHECKSUM, name: MIGRATION },
      { catalogVersion: 2, checksum: CHECKSUM, name: SECOND_MIGRATION }
    ]);
  });

  itWithRuntime.for([
    0,
    HIGHEST_STORABLE,
    ABOVE_STORABLE,
    BELOW_STORABLE,
    FRACTION,
    Number.NaN,
    Number.POSITIVE_INFINITY
  ])("answers version_not_found for version %s", async (version, { runtime }) => {
    expect(await runtime.read(version)).toStrictEqual(notFound);
  });
});
