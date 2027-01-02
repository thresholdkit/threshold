import { type ApplyMessage, applyMessageSchema, hashValue } from "@thresholdkit/migration-protocol";
import { type Nullable, nook, ok } from "@thresholdkit/utilities";
import { afterEach, assert, describe, expect, it, vi } from "vite-plus/test";

import type { ApplyOp } from "../catalog/applyOp";
import type { CatalogModel } from "../catalog/readCatalogModel";
import type { ApplyFile, ApplyStore, LedgerEntry } from "./applyStore";

import { createIssuer } from "../dispatch/createIssuer";
import { type Authorized, MAX_ACTIVE_APPLIES } from "../runtime/engine";
import { type ApplyCommand, catalogCommands } from "../runtime/engineCommand";
import { createStorageDouble } from "../testing/storageDouble.testUtils";
import { APPLY_TIMEOUT_MS, createApply } from "./createApply";

type TestTenantRef = { scopeId: string };

const REF = { scopeId: "scope" } satisfies TestTenantRef;
const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const SECRET_DETAIL = "relation secret_table is broken";
const QUERY_CANCELED = "57014";
const FOREIGN_KEY_VIOLATION = "23503";
const STRING_TOO_LONG = "22001";
const UNDEFINED_TABLE = "42P01";
const RECHECK_TAIL = 2;
const authorized = async () => true;
const RUNNING_BEFORE_RECHECK = 3;
const NEVER = new Promise<never>(() => undefined);
const EMPTY_CATALOG = { grants: {}, limits: {}, namespaces: {}, plans: {} } satisfies CatalogModel;
const acceptOp: ApplyOp = ({ catalog }) => ok({ catalog, warnings: [] });

const entryOf = async ({ index, migration }: { index: number; migration: string }) => {
  const op = {
    definition: "grant",
    key: `sso-${migration}-${index}`,
    op: "create",
    spec: { type: "boolean" }
  } as const;

  return { hash: await hashValue(op), id: index + 1, op, path: `items/n${index}` };
};

const fileNamed = async ({ migration, ops = 1 }: { migration: string; ops?: number }): Promise<ApplyFile> => ({
  checksum: CHECKSUM,
  migration,
  ops: await Promise.all(Array.from({ length: ops }, (_unused, index) => entryOf({ index, migration })))
});

// For the refusals that come before the agreement is compared.
const NO_AGREEMENT = "0".repeat(CHECKSUM_LENGTH);

const realCall = ({
  expectedHeadVersion = null,
  file
}: {
  expectedHeadVersion?: Nullable<number>;
  file: ApplyFile & { agreement?: string };
}) =>
  ({
    actor: "actor",
    command: {
      request: { dryRun: false, expectedHeadVersion, files: [{ agreement: NO_AGREEMENT, ...file }] },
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

// `atStart` answers the check before an apply reads or sends anything, and `recheck` the one before its commit.
const setUp = ({
  applyOp = acceptOp,
  atStart = authorized,
  beforeCommitSettles,
  beforeRollbackSettles,
  ledger = [],
  overrides = {},
  overridesFor,
  recheck
}: {
  applyOp?: ApplyOp;
  atStart?: () => Promise<boolean>;
  beforeCommitSettles?: () => Promise<void>;
  beforeRollbackSettles?: () => Promise<void>;
  ledger?: LedgerEntry[];
  overrides?: Partial<ApplyStore>;
  overridesFor?: (a: { index: number }) => Partial<ApplyStore>;
  recheck?: (a: { controller: AbortController; index: number }) => Promise<boolean>;
} = {}) => {
  const calls: string[] = [];
  const storage = createStorageDouble<TestTenantRef>({ beforeCommitSettles, beforeRollbackSettles });
  const issuer = createIssuer<TestTenantRef>();
  const controller = new AbortController();
  let rechecks = 0;
  let stores = 0;
  const guard = {
    recheck: vi.fn(async () => {
      calls.push("recheck");

      const index = rechecks;

      rechecks += 1;

      return recheck === undefined ? true : recheck({ controller, index });
    })
  };
  const openStore = (): ApplyStore => {
    const entries = [...ledger];
    const index = stores;

    stores += 1;

    return {
      openVersion: async ({ checksum, migrationName, version }) => {
        calls.push("openVersion");
        entries.push({ catalogVersion: version, checksum, name: migrationName });
      },
      readCatalog: async () => {
        calls.push("readCatalog");

        return EMPTY_CATALOG;
      },
      readLedger: async () => {
        calls.push("readLedger");

        return [...entries];
      },
      settleConstraints: async () => {
        calls.push("settleConstraints");
      },
      tryCatalogLock: async () => {
        calls.push("tryCatalogLock");

        return true;
      },
      tryInstanceGate: async () => {
        calls.push("tryInstanceGate");

        return true;
      },
      writeOp: async () => {
        calls.push("writeOp");
      },
      ...overrides,
      ...overridesFor?.({ index })
    };
  };
  const applyWith = createApply<TestTenantRef>({
    applyOp,
    isIssued: issuer.isIssued,
    openStore,
    storage: storage.storage
  });
  const apply = ({
    call,
    onFailure,
    signal = controller.signal
  }: {
    call: Authorized<ApplyCommand, TestTenantRef>;
    onFailure?: (error: unknown) => void;
    signal?: AbortSignal;
  }) => {
    let asked = false;
    const perApply = {
      recheck: async () => {
        if (asked) {
          return guard.recheck();
        }

        asked = true;
        calls.push("recheck");

        return atStart();
      }
    };

    return applyWith({ call: issuer.issue(call), guard: perApply, onFailure, signal });
  };

  return { apply, applyWith, calls, controller, guard, issuer, storage };
};

// The dry run that every execution needs, beside a store of its own, and the file with what it answered.
const agreedOn = async (file: ApplyFile) => {
  const { apply } = setUp();
  const { received } = await collect(apply({ call: dryCall({ files: [file] }) }));
  const done = received.find((message) => message.type === "done");

  assert(done);

  return { ...file, agreement: done.agreement };
};

const unagreed = await fileNamed({ migration: "001-first", ops: 2 });
const first = await agreedOn(unagreed);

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
        agreement: first.agreement,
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

    expect(calls).toStrictEqual([
      "tryInstanceGate",
      "tryCatalogLock",
      "recheck",
      "readLedger",
      "openVersion",
      "readCatalog",
      "writeOp",
      "writeOp",
      "settleConstraints",
      "recheck"
    ]);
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
          // Lets the work reach the recheck, so the reader leaves while it is pending.
          await flush();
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

  it("rechecks once more before the commit, after the last file's ledger row and ops", async () => {
    const { apply, calls, guard } = setUp();

    await collect(apply({ call: realCall({ file: first }) }));

    expect(guard.recheck).toHaveBeenCalledTimes(1);
    expect(calls.slice(-RECHECK_TAIL)).toStrictEqual(["settleConstraints", "recheck"]);
  });

  it.each([
    { call: realCall({ file: first }), what: "an apply" },
    { call: dryCall({ files: [unagreed] }), what: "a dry run" }
  ])("answers only unauthorized to $what of a caller that may no longer run it", async ({ call }) => {
    const { apply, calls, storage } = setUp({ atStart: async () => false });

    const { received } = await collect(apply({ call }));

    expect(received).toStrictEqual([{ code: "unauthorized", detail: "This call is not authorized", type: "error" }]);
    expect(calls).toStrictEqual(["tryInstanceGate", "tryCatalogLock", "recheck"]);
    expect(storage.commitCount()).toBe(0);
  });

  it("a dry run does not recheck before it ends", async () => {
    const { apply, guard } = setUp();

    await collect(apply({ call: dryCall({ files: [unagreed] }) }));

    expect(guard.recheck).not.toHaveBeenCalled();
  });

  it("times out with session_timeout even when the recheck never settles", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const { apply, guard, storage } = setUp({ recheck: () => NEVER });
    const reading = collect(apply({ call: realCall({ file: first }) }));

    await untilCalled(guard.recheck);
    await vi.advanceTimersByTimeAsync(APPLY_TIMEOUT_MS);

    const { failure, received } = await reading;

    expect(failure).toBeNull();
    expect(received.at(-1)).toStrictEqual({
      code: "session_timeout",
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

  it("maps a cancelled statement to session_timeout", async () => {
    const { apply, storage } = setUp({
      overrides: {
        readLedger: async () => {
          throw errorWithCode({ code: QUERY_CANCELED, message: SECRET_DETAIL });
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received).toStrictEqual([{ code: "session_timeout", detail: "The migration took too long", type: "error" }]);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("a dry run streams ready to done for each file and rolls back", async () => {
    const { apply, storage } = setUp();

    const files = [await fileNamed({ migration: "001-first" }), await fileNamed({ migration: "002-second" })];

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

  it("an unexpected error answers internal_error, then throws the original", async () => {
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
      { code: "internal_error", detail: "The migration failed unexpectedly", type: "error" }
    ]);
    expect(JSON.stringify(received)).not.toContain(SECRET_DETAIL);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("answers internal_error and throws the original when the commit fails", async () => {
    const original = new Error(SECRET_DETAIL);
    const { apply } = setUp({
      beforeCommitSettles: async () => {
        throw original;
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBe(original);
    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result", "error"]);
    expect(received.at(-1)).toMatchObject({ code: "internal_error", detail: "The migration failed unexpectedly" });
  });

  it("ends as always with a listener that rejects", async () => {
    const original = new Error(SECRET_DETAIL);
    const { apply } = setUp({
      beforeCommitSettles: async () => {
        throw original;
      }
    });
    const onFailure = vi.fn(async () => Promise.reject(new Error("the listener failed too")));

    const { failure, received } = await collect(apply({ call: realCall({ file: first }), onFailure }));

    expect(failure).toBe(original);
    expect(received.at(-1)).toMatchObject({ code: "internal_error", type: "error" });
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(original);
  });

  it("tells onFailure when the apply ends, without the messages being read on", async () => {
    const original = new Error(SECRET_DETAIL);
    const onFailure = vi.fn(() => {
      throw new Error("the listener failed too");
    });
    const { apply } = setUp({
      beforeCommitSettles: async () => {
        throw original;
      }
    });
    const messages = apply({ call: realCall({ file: first }), onFailure })[Symbol.asyncIterator]();

    await messages.next();
    await untilCalled(onFailure);

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(original);
    await messages.next();
    await messages.next();
    await messages.next();
    await expect(messages.next()).rejects.toBe(original);
  });

  it("does not tell onFailure of a refusal", async () => {
    const onFailure = vi.fn();
    const { apply } = setUp({ recheck: async () => false });

    await collect(apply({ call: realCall({ file: first }), onFailure }));

    expect(onFailure).not.toHaveBeenCalled();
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
      { code: "in_progress", detail: "Too many migrations are running on this instance; retry", type: "error" }
    ]);

    release.resolve(true);
    await Promise.all(running.map((iterator) => collect({ [Symbol.asyncIterator]: () => iterator })));

    const afterwards = await collect(apply({ call: realCall({ file: first }) }));

    expect(afterwards.received.at(-1)).toMatchObject({ type: "done" });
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

type Arrange = (controller: AbortController) => Parameters<typeof setUp>[0];

const applied = ({ name, checksum = CHECKSUM }: { name: string; checksum?: string }) => ({
  catalogVersion: 1,
  checksum,
  name
});

describe("createApply settles its transaction", () => {
  it("writes nothing of a file with a step that does not match its hash", async () => {
    const { apply, calls, storage } = setUp();
    const [intact, changed] = unagreed.ops;

    assert(intact && changed);

    const file = { ...unagreed, ops: [intact, { ...changed, hash: intact.hash }] };
    const { received } = await collect(apply({ call: realCall({ file }) }));

    expect(received).toStrictEqual([
      { code: "step_mismatch", detail: "Step 2 does not match its hash", id: 2, type: "error" }
    ]);
    expect(calls).not.toContain("openVersion");
    expect(storage.rollbackCount()).toBe(1);
  });

  it("writes nothing of a file under an agreement on something else", async () => {
    const { apply, calls, storage } = setUp();

    const { received } = await collect(apply({ call: realCall({ file: unagreed }) }));

    expect(received).toStrictEqual([
      {
        code: "step_mismatch",
        detail: "The migration 001-first, or the catalog before it, is not what was agreed on",
        type: "error"
      }
    ]);
    expect(calls).not.toContain("openVersion");
    expect(storage.rollbackCount()).toBe(1);
  });

  it("agrees in a dry run on a later file as the execution after the earlier one sees it", async () => {
    const later = await fileNamed({ migration: "002-second" });
    const checking = setUp();
    const checked = await collect(checking.apply({ call: dryCall({ files: [unagreed, later] }) }));
    const [, agreement] = checked.received.flatMap((message) => (message.type === "done" ? [message.agreement] : []));

    assert(agreement);

    const { apply } = setUp({ ledger: [applied({ name: "001-first" })] });
    const call = realCall({ expectedHeadVersion: 1, file: { ...later, agreement } });
    const { received } = await collect(apply({ call }));

    expect(received.at(-1)).toMatchObject({ agreement, type: "done" });
  });

  it("commits a success once", async () => {
    const { apply, storage } = setUp();

    await collect(apply({ call: realCall({ file: first }) }));

    expect(storage.commitCount()).toBe(1);
    expect(storage.rollbackCount()).toBe(0);
  });

  it.each<{ arrange: Arrange; call?: Authorized<ApplyCommand, TestTenantRef>; code: string; refusal: string }>([
    {
      arrange: () => ({ overrides: { tryInstanceGate: async () => false } }),
      code: "in_progress",
      refusal: "a running restore"
    },
    {
      arrange: () => ({ overrides: { tryCatalogLock: async () => false } }),
      code: "in_progress",
      refusal: "a held catalog lock"
    },
    {
      arrange: () => ({ atStart: async () => false }),
      code: "unauthorized",
      refusal: "a caller refused before the start"
    },
    {
      arrange: () => ({ recheck: async () => false }),
      code: "unauthorized",
      refusal: "a caller refused before the commit"
    },
    {
      arrange: () => ({ ledger: [applied({ name: "001-first" })] }),
      code: "already_applied",
      refusal: "an applied migration"
    },
    {
      arrange: () => ({ ledger: [applied({ checksum: "b".repeat(CHECKSUM_LENGTH), name: "001-first" })] }),
      code: "checksum_mismatch",
      refusal: "a changed migration"
    },
    {
      arrange: () => ({ ledger: [applied({ name: "000-other" })] }),
      code: "head_mismatch",
      refusal: "another head"
    },
    {
      arrange: () => ({ ledger: [applied({ name: "900-later" })] }),
      call: realCall({ expectedHeadVersion: 1, file: first }),
      code: "out_of_order",
      refusal: "a migration out of order"
    },
    {
      arrange: () => ({}),
      call: dryCall({ files: [unagreed, unagreed] }),
      code: "already_applied",
      refusal: "a dry run's second file"
    }
  ])("rolls back once for $refusal", async ({ arrange, call = realCall({ file: first }), code }) => {
    const { apply, storage } = setUp(arrange(new AbortController()));

    const { failure, received } = await collect(apply({ call }));

    expect(failure).toBeNull();
    expect(received.at(-1)).toMatchObject({ code, type: "error" });
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it.each<{ arrange: Arrange; call?: Authorized<ApplyCommand, TestTenantRef>; moment: string; sent: string[] }>([
    {
      arrange: (controller) => ({
        overrides: {
          tryCatalogLock: async () => {
            controller.abort();

            return true;
          }
        }
      }),
      moment: "with the catalog lock",
      sent: []
    },
    {
      arrange: (controller) => ({
        atStart: async () => {
          controller.abort();

          return true;
        }
      }),
      moment: "with the first permission check",
      sent: []
    },
    {
      arrange: (controller) => ({
        atStart: async () => {
          controller.abort();

          return false;
        }
      }),
      moment: "together with a refusal",
      sent: []
    },
    {
      arrange: (controller) => ({
        overrides: {
          openVersion: async () => {
            controller.abort();
          }
        }
      }),
      moment: "after the version was written",
      sent: []
    },
    {
      arrange: (controller) => ({
        overrides: {
          tryCatalogLock: async () => {
            controller.abort();

            return true;
          }
        }
      }),
      call: dryCall({ files: [unagreed] }),
      moment: "with the catalog lock of a dry run",
      sent: []
    },
    {
      arrange: (controller) => ({
        overrides: {
          openVersion: async () => {
            controller.abort();
          }
        }
      }),
      call: dryCall({ files: [unagreed] }),
      moment: "after a dry run wrote the version",
      sent: []
    }
  ])(
    "rolls back once and sends no error for a stop $moment",
    async ({ arrange, call = realCall({ file: first }), sent }) => {
      const controller = new AbortController();
      const { apply, storage } = setUp(arrange(controller));

      const { failure, received } = await collect(apply({ call, signal: controller.signal }));

      expect(failure).toBeNull();
      expect(received.map(({ type }) => type)).toStrictEqual(sent);
      expect(storage.commitCount()).toBe(0);
      expect(storage.rollbackCount()).toBe(1);
    }
  );

  it.each<{ arrange: (lost: Error) => ReturnType<Arrange>; check: string }>([
    { arrange: (lost) => ({ atStart: async () => Promise.reject(lost) }), check: "first" },
    { arrange: (lost) => ({ recheck: async () => Promise.reject(lost) }), check: "last" }
  ])("rolls back once and throws the error of the $check permission check", async ({ arrange }) => {
    const lost = new Error(SECRET_DETAIL);
    const onFailure = vi.fn();
    const { apply, storage } = setUp(arrange(lost));

    const { failure, received } = await collect(apply({ call: realCall({ file: first }), onFailure }));

    expect(failure).toBe(lost);
    expect(onFailure.mock.calls).toStrictEqual([[lost]]);
    expect(received.at(-1)).toStrictEqual({
      code: "internal_error",
      detail: "The migration failed unexpectedly",
      type: "error"
    });
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it.each<{ arrange: Arrange; call?: Authorized<ApplyCommand, TestTenantRef>; outcome: string }>([
    { arrange: () => ({ recheck: async () => false }), outcome: "a refusal" },
    {
      arrange: (controller) => ({
        recheck: async () => {
          controller.abort();

          return true;
        }
      }),
      outcome: "a stop"
    },
    { arrange: () => ({}), call: dryCall({ files: [unagreed] }), outcome: "a dry run" }
  ])(
    "answers internal_error when the rollback of $outcome fails",
    async ({ arrange, call = realCall({ file: first }) }) => {
      const lost = new Error(SECRET_DETAIL);
      const controller = new AbortController();
      const { apply } = setUp({
        ...arrange(controller),
        beforeRollbackSettles: async () => Promise.reject(lost)
      });

      const { failure, received } = await collect(apply({ call, signal: controller.signal }));

      expect(failure).toBe(lost);
      expect(received.filter(({ type }) => type === "error")).toStrictEqual([
        { code: "internal_error", detail: "The migration failed unexpectedly", type: "error" }
      ]);
    }
  );
});

type Scenario = {
  name: string;
  overridesFor?: (a: { index: number }) => Partial<ApplyStore>;
  recheck?: (a: { controller: AbortController; index: number }) => Promise<boolean>;
  run: (a: {
    advance: () => Promise<void>;
    applyFirst: () => AsyncIterable<ApplyMessage>;
    controller: AbortController;
    untilRechecked: () => Promise<void>;
  }) => Promise<void>;
};

describe("createApply slot, timer and listener release", () => {
  const fail = async () => {
    throw new Error(SECRET_DETAIL);
  };
  const scenarios: Scenario[] = [
    {
      name: "a refusal",
      overridesFor: ({ index }) => (index === 0 ? { tryCatalogLock: async () => false } : {}),
      run: async ({ applyFirst }) => {
        await collect(applyFirst());
      }
    },
    {
      name: "a store error",
      overridesFor: ({ index }) => (index === 0 ? { readLedger: fail } : {}),
      run: async ({ applyFirst }) => {
        await collect(applyFirst());
      }
    },
    {
      name: "an abort",
      recheck: async ({ controller, index }) => {
        if (index === 0) {
          controller.abort();

          return true;
        }

        return NEVER;
      },
      run: async ({ applyFirst }) => {
        await collect(applyFirst());
      }
    },
    {
      name: "a deadline",
      recheck: () => NEVER,
      run: async ({ advance, applyFirst, untilRechecked }) => {
        const reading = collect(applyFirst());

        await untilRechecked();
        await advance();
        await reading;
      }
    },
    {
      name: "a reader leaving",
      recheck: () => NEVER,
      run: async ({ applyFirst }) => {
        for await (const message of applyFirst()) {
          if (message.type === "ready") {
            // The work reaches the recheck that never settles before the reader leaves.
            await flush();
            break;
          }
        }
      }
    }
  ];

  it.each(scenarios)("leaves MAX_ACTIVE_APPLIES free slots after $name", async ({ overridesFor, recheck, run }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    const release = Promise.withResolvers<boolean>();
    const { apply, controller, guard } = setUp({
      overridesFor,
      recheck: async (a) => (a.index === 0 && recheck !== undefined ? recheck(a) : release.promise)
    });
    const applyFirst = () => apply({ call: realCall({ file: first }), signal: controller.signal });

    await run({
      advance: async () => {
        await vi.advanceTimersByTimeAsync(APPLY_TIMEOUT_MS);
      },
      applyFirst,
      controller,
      untilRechecked: () => untilCalled(guard.recheck)
    });

    const fresh = Array.from({ length: MAX_ACTIVE_APPLIES }, () =>
      apply({ call: realCall({ file: first }), signal: new AbortController().signal })[Symbol.asyncIterator]()
    );
    const firstMessages = await Promise.all(fresh.map((iterator) => iterator.next()));

    expect(firstMessages.map(({ value }) => value)).toStrictEqual(
      fresh.map(() => ({ headVersion: null, type: "ready" }))
    );

    release.resolve(true);
    await Promise.all(fresh.map((iterator) => collect({ [Symbol.asyncIterator]: () => iterator })));

    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["completion", "a reader leaving"])("removes the abort listener after %s", async (ending) => {
    const { signal } = new AbortController();
    const added = vi.spyOn(signal, "addEventListener");
    const removed = vi.spyOn(signal, "removeEventListener");
    const { apply } = setUp({ recheck: () => (ending === "completion" ? Promise.resolve(true) : NEVER) });

    for await (const message of apply({ call: realCall({ file: first }), signal })) {
      if (ending !== "completion" && message.type === "ready") {
        break;
      }
    }

    const [, listener] = added.mock.calls[0] ?? [];

    expect(removed).toHaveBeenCalledWith("abort", listener);
  });
});

const startPending = async () => {
  const release = Promise.withResolvers<boolean>();
  const { apply, guard, storage } = setUp({ recheck: () => release.promise });
  const iterator = apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]();

  await Promise.all(Array.from({ length: RUNNING_BEFORE_RECHECK }, () => iterator.next()));
  await untilCalled(guard.recheck);

  return { iterator, pending: iterator.next(), release, storage };
};

describe("createApply stopping", () => {
  it("return() while next() is pending stops the work before it can commit", async () => {
    const { iterator, pending, release, storage } = await startPending();
    const returning = iterator.return?.();

    release.resolve(true);
    await Promise.all([pending, returning]);

    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("throw() while next() is pending stops the work and rejects with its error", async () => {
    const { iterator, pending, release, storage } = await startPending();
    const reason = new Error("caller gave up");
    const throwing = iterator.throw?.(reason);

    release.resolve(true);
    await pending;

    await expect(throwing).rejects.toBe(reason);
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("return() before the first next() takes no slot and opens no transaction", async () => {
    const release = Promise.withResolvers<boolean>();
    const { apply, storage } = setUp({ recheck: () => release.promise });
    const idle = apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]();

    await idle.return?.();

    const running = Array.from({ length: MAX_ACTIVE_APPLIES }, () =>
      apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]()
    );
    const firstMessages = await Promise.all(running.map((iterator) => iterator.next()));

    expect(firstMessages).toMatchObject([{ done: false }, { done: false }, { done: false }]);
    expect(storage.scopes).toHaveLength(MAX_ACTIVE_APPLIES);

    release.resolve(true);
    await Promise.all(running.map((iterator) => collect({ [Symbol.asyncIterator]: () => iterator })));
  });

  it("leaves a recheck that never settles when the signal aborts", async () => {
    const { apply, controller, guard, storage } = setUp({ recheck: () => NEVER });
    const reading = collect(apply({ call: realCall({ file: first }) }));

    await untilCalled(guard.recheck);
    controller.abort();

    const { failure, received } = await reading;

    expect(failure).toBeNull();
    expect(received.map(({ type }) => type)).toStrictEqual(["ready", "result", "result"]);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("a recheck that rejects after the stop won is not an unhandled rejection", async () => {
    const unhandled = vi.fn();
    const rejecting = Promise.withResolvers<boolean>();
    const { apply, controller, guard, storage } = setUp({ recheck: () => rejecting.promise });

    process.on("unhandledRejection", unhandled);

    try {
      const reading = collect(apply({ call: realCall({ file: first }) }));

      await untilCalled(guard.recheck);
      controller.abort();
      await reading;
      rejecting.reject(new Error(SECRET_DETAIL));
      await flush();
      await flush();

      expect(unhandled).not.toHaveBeenCalled();
      expect(storage.rollbackCount()).toBe(1);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("return() rejects with an unexpected error that happens while the reader leaves", async () => {
    const ledgerRead = Promise.withResolvers<LedgerEntry[]>();
    const original = new Error(SECRET_DETAIL);
    const readLedger = vi.fn(() => ledgerRead.promise);
    const { apply } = setUp({ overrides: { readLedger } });
    const iterator = apply({ call: realCall({ file: first }) })[Symbol.asyncIterator]();
    const pending = iterator.next();

    await untilCalled(readLedger);

    const returning = iterator.return?.();

    ledgerRead.reject(original);
    await pending;

    await expect(returning).rejects.toBe(original);
  });
});

const issueNamed = (code: string) => ({
  code,
  message: "Seats is still used",
  params: { plan: "pro" },
  path: [{ key: "seats", kind: "limit" as const }]
});

const brokenConstraint = () =>
  Object.assign(errorWithCode({ code: FOREIGN_KEY_VIOLATION, message: SECRET_DETAIL }), {
    constraint: "items_parent_fk"
  });

describe("createApply reports what an operation says", () => {
  it("answers a refused operation with its id, path and issues, rolls back and runs no later one", async () => {
    const applyOp = vi.fn<ApplyOp>(() =>
      nook({
        code: "invalid_configuration",
        detail: "Seats cannot be removed",
        issues: [issueNamed("still_used")],
        path: [{ key: "seats", kind: "limit" }]
      })
    );
    const { apply, calls, storage } = setUp({ applyOp });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received).toStrictEqual([
      { headVersion: null, type: "ready" },
      {
        code: "invalid_configuration",
        detail: "Seats cannot be removed",
        id: 1,
        issues: [{ ...issueNamed("still_used"), opId: 1 }],
        path: [{ key: "seats", kind: "limit" }],
        type: "error"
      }
    ]);
    expect(applyOp).toHaveBeenCalledTimes(1);
    expect(calls).not.toContain("writeOp");
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("sends a warning with its result and again with done", async () => {
    const applyOp: ApplyOp = ({ catalog }) => ok({ catalog, warnings: [issueNamed("unused")] });
    const { apply } = setUp({ applyOp });

    const call = realCall({ file: await agreedOn(await fileNamed({ migration: "001-first" })) });

    const { received } = await collect(apply({ call }));

    expect(received.slice(1)).toStrictEqual([
      { id: 1, type: "result", warnings: [{ ...issueNamed("unused"), opId: 1 }] },
      expect.objectContaining({ status: "warning", warnings: [{ ...issueNamed("unused"), opId: 1 }] })
    ]);
  });

  it("collects the warnings of two operations in done", async () => {
    const applyOp = vi
      .fn<ApplyOp>()
      .mockReturnValueOnce(ok({ catalog: EMPTY_CATALOG, warnings: [issueNamed("unused")] }))
      .mockReturnValueOnce(ok({ catalog: EMPTY_CATALOG, warnings: [issueNamed("hidden")] }));
    const { apply } = setUp({ applyOp });

    const { received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(received.at(-1)).toMatchObject({
      status: "warning",
      warnings: [
        { ...issueNamed("unused"), opId: 1 },
        { ...issueNamed("hidden"), opId: 2 }
      ]
    });
  });

  it("answers a constraint that a write breaks with its name and the id of the operation", async () => {
    const { apply, storage } = setUp({
      overrides: {
        writeOp: async () => {
          throw brokenConstraint();
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received.slice(1)).toStrictEqual([
      {
        code: "invalid_configuration",
        detail: "The migration breaks the constraint items_parent_fk",
        id: 1,
        type: "error"
      }
    ]);
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("answers a value that the database refuses without the message of the database", async () => {
    const { apply, storage } = setUp({
      overrides: {
        writeOp: async () => {
          throw errorWithCode({ code: STRING_TOO_LONG, message: SECRET_DETAIL });
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received.at(-1)).toStrictEqual({
      code: "invalid_configuration",
      detail: "The database refuses a value of the migration",
      id: 1,
      type: "error"
    });
    expect(storage.rollbackCount()).toBe(1);
  });

  it("answers a constraint found broken when constraints settle without an id", async () => {
    const { apply, storage } = setUp({
      overrides: {
        settleConstraints: async () => {
          throw brokenConstraint();
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBeNull();
    expect(received.at(-1)).toStrictEqual({
      code: "invalid_configuration",
      detail: "The migration breaks the constraint items_parent_fk",
      type: "error"
    });
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("keeps any other database error internal and leaks no detail", async () => {
    const original = errorWithCode({ code: UNDEFINED_TABLE, message: SECRET_DETAIL });
    const { apply } = setUp({
      overrides: {
        writeOp: async () => {
          throw original;
        }
      }
    });

    const { failure, received } = await collect(apply({ call: realCall({ file: first }) }));

    expect(failure).toBe(original);
    expect(received.at(-1)).toStrictEqual({
      code: "internal_error",
      detail: "The migration failed unexpectedly",
      type: "error"
    });
  });

  it("gives each operation the catalog that the one before it returned", async () => {
    const changed = { ...EMPTY_CATALOG, grants: { sso: { type: "boolean" } } } satisfies CatalogModel;
    const applyOp = vi.fn<ApplyOp>(() => ok({ catalog: changed, warnings: [] }));
    const { apply } = setUp({ applyOp });

    await collect(apply({ call: realCall({ file: first }) }));

    expect(applyOp.mock.calls.map(([{ catalog }]) => catalog)).toStrictEqual([EMPTY_CATALOG, changed]);
  });

  it("settles constraints for every file of a dry run", async () => {
    const { apply, calls } = setUp();
    const files = [await fileNamed({ migration: "001-first" }), await fileNamed({ migration: "002-second" })];

    await collect(apply({ call: dryCall({ files }) }));

    expect(calls.filter((call) => call === "writeOp" || call === "settleConstraints")).toStrictEqual([
      "writeOp",
      "settleConstraints",
      "writeOp",
      "settleConstraints"
    ]);
  });
});
