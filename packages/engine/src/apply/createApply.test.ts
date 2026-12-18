import { type ApplyMessage, applyMessageSchema } from "@thresholdkit/migration-protocol";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { Authorized } from "../engine";
import type { ApplyFile, ApplyStore, LedgerEntry } from "./applyStore";

import { createIssuer } from "../dispatch/createIssuer";
import { createStorageDouble } from "../dispatch/storageDouble.testUtils";
import { type ApplyCommand, catalogCommands } from "../engineCommand";
import { APPLY_TIMEOUT_MS, MAX_ACTIVE_APPLIES, createApply } from "./createApply";

type TestTenantRef = { scopeId: string };

const REF = { scopeId: "scope" } satisfies TestTenantRef;
const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const OTHER_CHECKSUM = "b".repeat(CHECKSUM_LENGTH);
const SECRET_DETAIL = "relation secret_table is broken";
const QUERY_CANCELED = "57014";
const RECHECK_TAIL = 2;
const RUNNING_BEFORE_RECHECK = 3;

const fileNamed = ({ migration, ops = 1 }: { migration: string; ops?: number }): ApplyFile => ({
  checksum: CHECKSUM,
  migration,
  ops: Array.from({ length: ops }, (_unused, index) => ({
    id: index + 1,
    op: { definition: "namespace", op: "create" },
    path: `items/n${index}`
  }))
});

const realCall = ({ expectedHeadVersion = null, file }: { expectedHeadVersion?: number | null; file: ApplyFile }) =>
  ({
    actor: "actor",
    command: {
      request: { dryRun: false, expectedHeadVersion, files: [file] },
      type: catalogCommands.apply
    },
    requestId: "request",
    tenant: REF
  }) satisfies Authorized<ApplyCommand, TestTenantRef>;

const dryCall = ({ files }: { files: ApplyFile[] }) =>
  ({
    actor: "actor",
    command: {
      request: { dryRun: true, expectedHeadVersion: null, files: [...files] },
      type: catalogCommands.apply
    },
    requestId: "request",
    tenant: REF
  }) satisfies Authorized<ApplyCommand, TestTenantRef>;

const errorWithCode = ({ code, message }: { code: string; message: string }) =>
  Object.assign(new Error(message), { code });

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const untilCalled = async (fn: { mock: { calls: unknown[] } }) => {
  while (fn.mock.calls.length === 0) {
    await flush();
  }
};

const collect = async (messages: AsyncIterable<ApplyMessage>) => {
  const received: ApplyMessage[] = [];
  let failure: unknown = null;

  try {
    for await (const message of messages) {
      received.push(message);
    }
  } catch (error) {
    failure = error;
  }

  return { failure, received };
};

const setUp = ({
  beforeCommitSettles,
  beforeRollbackSettles,
  ledger = [],
  overrides = {},
  recheck
}: {
  beforeCommitSettles?: () => Promise<void>;
  beforeRollbackSettles?: () => Promise<void>;
  ledger?: LedgerEntry[];
  overrides?: Partial<ApplyStore>;
  recheck?: (a: { controller: AbortController }) => Promise<boolean>;
} = {}) => {
  const calls: string[] = [];
  const storage = createStorageDouble<TestTenantRef>({ beforeCommitSettles, beforeRollbackSettles });
  const issuer = createIssuer<TestTenantRef>();
  const controller = new AbortController();
  const guard = {
    recheck: vi.fn(async () => {
      calls.push("recheck");

      return recheck === undefined ? true : recheck({ controller });
    })
  };
  const openStore = (): ApplyStore => {
    const entries = [...ledger];

    return {
      openVersion: async ({ checksum, migrationName, version }) => {
        calls.push("openVersion");
        entries.push({ catalogVersion: version, checksum, name: migrationName });
      },
      readLedger: async () => {
        calls.push("readLedger");

        return [...entries];
      },
      tryCatalogLock: async () => {
        calls.push("tryCatalogLock");

        return true;
      },
      tryInstanceGate: async () => {
        calls.push("tryInstanceGate");

        return true;
      },
      ...overrides
    };
  };
  const applyWith = createApply<TestTenantRef>({
    isIssued: issuer.isIssued,
    openStore,
    storage: storage.storage
  });
  const apply = ({
    call,
    signal = controller.signal
  }: {
    call: Authorized<ApplyCommand, TestTenantRef>;
    signal?: AbortSignal;
  }) => applyWith({ call: issuer.issue(call), guard, signal });

  return { apply, applyWith, calls, controller, guard, issuer, storage };
};

const first = fileNamed({ migration: "001-first", ops: 2 });

afterEach(() => {
  vi.useRealTimers();
});

describe("createApply", () => {
  it("streams ready, results and done", async () => {
    const { apply, storage } = setUp();

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received).toStrictEqual([
      { headVersion: null, type: "ready" },
      { id: 1, type: "result", warnings: [] },
      { id: 2, type: "result", warnings: [] },
      {
        after: 1,
        before: null,
        report: { durationMs: expect.any(Number), ops: 2 },
        status: "success",
        type: "done",
        warnings: []
      }
    ]);
    expect(received.map((message) => applyMessageSchema.safeParse(message).success)).toStrictEqual([
      true,
      true,
      true,
      true
    ]);
    expect(storage.scopes).toStrictEqual([
      expect.objectContaining({
        accessMode: "read write",
        isolation: "read committed",
        tenant: REF,
        timeoutMs: 600_000
      })
    ]);
  });

  it("emits done only after storage commits", async () => {
    const commit = Promise.withResolvers<void>();
    const { apply, guard } = setUp({ beforeCommitSettles: () => commit.promise });
    const received: ApplyMessage[] = [];
    const reading = (async () => {
      for await (const message of apply({ call: realCall({ file: first }) })) {
        received.push(message);
      }
    })();

    await vi.waitFor(() => expect(guard.recheck).toHaveBeenCalledTimes(1));
    await flush();

    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result"]);

    commit.resolve();
    await reading;

    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result", "done"]);
  });

  it("takes the instance gate, then the catalog lock, before reading", async () => {
    const { apply, calls } = setUp();

    await collect(apply({ call: realCall({ file: first }) }));

    expect(calls).toStrictEqual(["tryInstanceGate", "tryCatalogLock", "readLedger", "openVersion", "recheck"]);
  });

  it.each([
    {
      detail: "A restore is running; retry shortly",
      name: "instance gate",
      overrides: { tryInstanceGate: async () => false }
    },
    { detail: "Another migration is running", name: "catalog lock", overrides: { tryCatalogLock: async () => false } }
  ])("refuses inProgress when the $name is taken", async ({ detail, overrides }) => {
    const { apply, calls, storage } = setUp({ overrides });

    const { received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(received).toStrictEqual([{ code: "inProgress", detail, type: "error" }]);
    expect(storage.rollbackCount()).toBe(1);
    expect(calls).not.toContain("openVersion");
  });

  it("an abort before commit rolls back and ends without done", async () => {
    const { apply, storage } = setUp({
      recheck: async ({ controller }) => {
        controller.abort();

        return true;
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result"]);
    expect(storage.rollbackCount()).toBe(1);
    expect(storage.commitCount()).toBe(0);
  });

  it("an already aborted signal never opens a transaction", async () => {
    const { apply, controller, storage } = setUp();

    controller.abort();

    const { received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(received).toStrictEqual([]);
    expect(storage.scopes).toStrictEqual([]);
  });

  it("stopping the reader rolls back", async () => {
    const release = Promise.withResolvers<boolean>();
    const { apply, guard, storage } = setUp({ recheck: () => release.promise });
    const reading = (async () => {
      for await (const message of apply({ call: realCall({ file: first }) })) {
        if (message.type === "ready") {
          break;
        }
      }
    })();

    await vi.waitFor(() => expect(guard.recheck).toHaveBeenCalledTimes(1));
    release.resolve(true);
    await reading;

    expect(storage.rollbackCount()).toBe(1);
    expect(storage.commitCount()).toBe(0);
  });

  it("an abort after the commit started does not change the outcome", async () => {
    const commit = Promise.withResolvers<void>();
    const { apply, controller, guard } = setUp({ beforeCommitSettles: () => commit.promise });
    const reading = collect(apply({ call: realCall({ file: first }) }));

    await vi.waitFor(() => expect(guard.recheck).toHaveBeenCalledTimes(1));
    await flush();
    controller.abort();
    commit.resolve();

    const { received } = await reading;

    expect(received.at(-1)).toMatchObject({ after: 1, type: "done" });
  });

  it("a failed recheck answers unauthorized and rolls back", async () => {
    const { apply, storage } = setUp({ recheck: async () => false });

    const { received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result", "error"]);
    expect(received.at(-1)).toStrictEqual({
      code: "unauthorized",
      detail: "This call is not authorized",
      type: "error"
    });
    expect(storage.rollbackCount()).toBe(1);
  });

  it("rechecks once, after the last file's ledger row and ops", async () => {
    const { apply, calls, guard } = setUp();

    await collect(apply({ call: realCall({ file: first }) }));

    expect(guard.recheck).toHaveBeenCalledTimes(1);
    expect(calls.slice(-RECHECK_TAIL)).toStrictEqual(["openVersion", "recheck"]);
  });

  it("a dry run never rechecks", async () => {
    const { apply, guard } = setUp();

    await collect(apply({ call: dryCall({ files: [first] }) }));

    expect(guard.recheck).not.toHaveBeenCalled();
  });

  it("times out with sessionTimeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const release = Promise.withResolvers<boolean>();
    const { apply, guard, storage } = setUp({ recheck: () => release.promise });
    const reading = collect(apply({ call: realCall({ file: first }) }));

    await untilCalled(guard.recheck);
    await vi.advanceTimersByTimeAsync(APPLY_TIMEOUT_MS);
    release.resolve(true);

    const { failure, received } = await reading;

    expect(failure).toBeNull();
    expect(received.at(-1)).toStrictEqual({
      code: "sessionTimeout",
      detail: "The migration took too long",
      type: "error"
    });
    expect(storage.rollbackCount()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not time out before the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const release = Promise.withResolvers<boolean>();
    const { apply, guard } = setUp({ recheck: () => release.promise });
    const reading = collect(apply({ call: realCall({ file: first }) }));

    await untilCalled(guard.recheck);
    await vi.advanceTimersByTimeAsync(APPLY_TIMEOUT_MS - 1);
    release.resolve(true);

    const { received } = await reading;

    expect(received.at(-1)).toMatchObject({ type: "done" });
  });

  it("maps a cancelled statement to sessionTimeout", async () => {
    const { apply, storage } = setUp({
      overrides: {
        readLedger: async () => {
          throw errorWithCode({ code: QUERY_CANCELED, message: SECRET_DETAIL });
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received).toStrictEqual([{ code: "sessionTimeout", detail: "The migration took too long", type: "error" }]);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("a dry run streams ready to done for each file and rolls back", async () => {
    const { apply, storage } = setUp();

    const files = [fileNamed({ migration: "001-first" }), fileNamed({ migration: "002-second" })];

    const { failure, received } = await collect(apply({ call: dryCall({ files }) }));

    expect(failure).toBeNull();
    expect(received.map((message) => message.type)).toStrictEqual([
      "ready",
      "result",
      "done",
      "ready",
      "result",
      "done"
    ]);
    expect(received.filter(({ type }) => type === "ready")).toStrictEqual([
      { headVersion: null, type: "ready" },
      { headVersion: 1, type: "ready" }
    ]);
    expect(received.filter(({ type }) => type === "done")).toStrictEqual([
      expect.objectContaining({ after: 1, before: null }),
      expect.objectContaining({ after: 2, before: 1 })
    ]);
    expect(storage.rollbackCount()).toBe(1);
    expect(storage.commitCount()).toBe(0);
  });

  it("refuses a file whose name is already in the ledger", async () => {
    const { apply, calls } = setUp({ ledger: [{ catalogVersion: 1, checksum: CHECKSUM, name: "001-first" }] });

    const { received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(received).toStrictEqual([
      { code: "alreadyApplied", detail: "Migration 001-first is already applied", type: "error" }
    ]);
    expect(calls).not.toContain("openVersion");
  });

  it("refuses a changed checksum", async () => {
    const { apply } = setUp({ ledger: [{ catalogVersion: 1, checksum: OTHER_CHECKSUM, name: "001-first" }] });

    const { received } = await collect(apply({ call: realCall({ expectedHeadVersion: 1, file: first }) }));

    expect(received).toMatchObject([{ code: "checksumMismatch", type: "error" }]);
  });

  it("an unexpected error answers internalError, then throws the original", async () => {
    const original = new Error(SECRET_DETAIL);
    const { apply, storage } = setUp({
      overrides: {
        openVersion: async () => {
          throw original;
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBe(original);
    expect(received).toStrictEqual([
      { code: "internalError", detail: "The migration failed unexpectedly", type: "error" }
    ]);
    expect(JSON.stringify(received)).not.toContain(SECRET_DETAIL);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("answers internalError and throws the original when the commit fails", async () => {
    const original = new Error(SECRET_DETAIL);
    const { apply } = setUp({
      beforeCommitSettles: async () => {
        throw original;
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBe(original);
    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result", "error"]);
    expect(received.at(-1)).toMatchObject({ code: "internalError", detail: "The migration failed unexpectedly" });
  });

  it("pushes an error line only after the rollback has settled", async () => {
    const rollback = Promise.withResolvers<void>();
    const { apply } = setUp({ beforeRollbackSettles: () => rollback.promise, recheck: async () => false });
    const received: ApplyMessage[] = [];
    const reading = (async () => {
      for await (const message of apply({ call: realCall({ file: first }) })) {
        received.push(message);
      }
    })();

    await vi.waitFor(() => expect(received).toHaveLength(RUNNING_BEFORE_RECHECK));
    await flush();

    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result"]);

    rollback.resolve();
    await reading;

    expect(received.at(-1)).toMatchObject({ code: "unauthorized", type: "error" });
  });

  it("refuses an unissued call without touching storage", async () => {
    const { applyWith, controller, guard, storage } = setUp();

    const { received } = await collect(
      applyWith({ call: realCall({ file: first }), guard, signal: controller.signal })
    );

    expect(received).toStrictEqual([{ code: "unauthorized", detail: "This call is not authorized", type: "error" }]);
    expect(storage.scopes).toStrictEqual([]);
  });

  it("refuses a fourth concurrent apply and frees the slot afterwards", async () => {
    const release = Promise.withResolvers<boolean>();
    const { apply, guard } = setUp({ recheck: () => release.promise });
    const running = Array.from({ length: MAX_ACTIVE_APPLIES }, () =>
      apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]()
    );

    await Promise.all(running.map((iterator) => iterator.next()));
    await vi.waitFor(() => expect(guard.recheck).toHaveBeenCalledTimes(MAX_ACTIVE_APPLIES));

    const refused = await collect(apply({ call: realCall({ file: first }) }));

    expect(refused.received).toStrictEqual([
      { code: "inProgress", detail: "Too many migrations are running on this instance; retry", type: "error" }
    ]);

    release.resolve(true);
    await Promise.all(running.map((iterator) => collect({ [Symbol.asyncIterator]: () => iterator })));

    const afterwards = await collect(apply({ call: realCall({ file: first }) }));

    expect(afterwards.received.at(-1)).toMatchObject({ type: "done" });
  });

  it("frees the slot and the timer after each aborted apply", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    let current = new AbortController();
    const { apply } = setUp({
      recheck: async () => {
        current.abort();

        return true;
      }
    });

    for (let attempt = 0; attempt <= MAX_ACTIVE_APPLIES; attempt += 1) {
      current = new AbortController();

      const { received } = await collect(apply({ call: realCall({ file: first }), signal: current.signal }));

      expect(received.map(({ type }) => type)).not.toContain("done");
    }

    expect(vi.getTimerCount()).toBe(0);
  });

  it("a slow reader does not hold the transaction", async () => {
    const { apply, storage } = setUp();
    const iterator = apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]();

    expect(await iterator.next()).toStrictEqual({ done: false, value: { headVersion: null, type: "ready" } });

    await vi.waitFor(() => expect(storage.commitCount()).toBe(1));

    const rest = await collect({ [Symbol.asyncIterator]: () => iterator });

    expect(rest.received.map(({ type }) => type)).toStrictEqual(["result", "result", "done"]);
  });
});
