import type { ApplyMessage } from "@thresholdkit/migration-protocol";

import { type ApplyErrorCode, applyErrorCodes, applyMessageTypes, doneStatuses } from "@thresholdkit/domain";
import { MINUTE, type Nullable, type UnionOf, nook, ok } from "@thresholdkit/utilities";

import type { Authorized, Engine } from "../engine";
import type { ApplyCommand } from "../engineCommand";
import type { EngineDB } from "../engineDb";
import type { ApplyFile, ApplyStore } from "./applyStore";

import { dbErrorCodes, getErrorCode } from "../pgErrors";
import { type EngineStorage, type TenantTransaction, tenantAccessModes, tenantIsolationLevels } from "../storagePort";
import { applyErrorDetails, toErrorMessage } from "./applyErrors";
import { createApplySlots } from "./applySlots";
import { checkBegin, headOf } from "./checkBegin";
import { createMessageQueue } from "./messageQueue";
import { skeletonApply } from "./skeletonApply";

const APPLY_TIMEOUT_MINUTES = 10;

export const APPLY_TIMEOUT_MS = APPLY_TIMEOUT_MINUTES * MINUTE;
export const MAX_ACTIVE_APPLIES = 3;

const FIRST_VERSION = 1;

const stopReasons = {
  readerLeft: "readerLeft",
  signalAborted: "signalAborted",
  timedOut: "timedOut"
} as const;

type StopReason = UnionOf<typeof stopReasons>;

// None of these is exported, so no other code can forge a rollback.
class ApplyRefusedError extends Error {
  readonly code: ApplyErrorCode;
  readonly detail: string;

  constructor({ code, detail }: { code: ApplyErrorCode; detail: string }) {
    super("Apply refused");
    this.name = "ApplyRefusedError";
    this.code = code;
    this.detail = detail;
  }
}

class ApplyStoppedError extends Error {
  constructor() {
    super("Apply stopped");
    this.name = "ApplyStoppedError";
  }
}

class DryRunCompleteError extends Error {
  constructor() {
    super("Dry run complete");
    this.name = "DryRunCompleteError";
  }
}

type Committed = { after: number; before: Nullable<number>; ops: number; startedAt: number };

const toDone = ({ after, before, ops, startedAt }: Committed) =>
  ({
    after,
    before,
    report: { durationMs: performance.now() - startedAt, ops },
    status: doneStatuses.success,
    type: applyMessageTypes.done,
    warnings: []
  }) satisfies ApplyMessage;

export const createApply = <TenantRef>({
  isIssued,
  openStore,
  storage
}: {
  isIssued: (call: object) => boolean;
  openStore: (tx: TenantTransaction<EngineDB>) => ApplyStore;
  storage: EngineStorage<TenantRef>;
}): Engine<TenantRef>["apply"] => {
  const slots = createApplySlots({ max: MAX_ACTIVE_APPLIES });

  // Never rejects: the outcome is data, so no caller path leaves an unhandled rejection.
  const settleTransaction = async ({
    call,
    guard,
    isStopped,
    push
  }: {
    call: Authorized<ApplyCommand, TenantRef>;
    guard: { recheck: () => Promise<boolean> };
    isStopped: () => boolean;
    push: (message: ApplyMessage) => void;
  }) => {
    const { dryRun, expectedHeadVersion, files } = call.command.request;

    const throwIfStopped = () => {
      if (isStopped()) {
        throw new ApplyStoppedError();
      }
    };

    const applyFile = async ({
      expectedHead,
      file,
      store
    }: {
      expectedHead: Nullable<number>;
      file: ApplyFile;
      store: ApplyStore;
    }): Promise<Committed> => {
      const startedAt = performance.now();
      const ledger = await store.readLedger();
      const before = headOf(ledger);
      const check = checkBegin({ expectedHeadVersion: expectedHead, file, ledger });

      if (!check.ok) {
        throw new ApplyRefusedError(check);
      }

      const after = (before ?? 0) + FIRST_VERSION;

      await store.openVersion({ checksum: file.checksum, migrationName: file.migration, version: after });
      throwIfStopped();
      push({ headVersion: before, type: applyMessageTypes.ready });

      for (const { id, op } of file.ops) {
        const { warnings } = await skeletonApply(op);

        push({ id, type: applyMessageTypes.result, warnings });
        throwIfStopped();
      }

      return { after, before, ops: file.ops.length, startedAt };
    };

    const work = async (tx: TenantTransaction<EngineDB>) => {
      const store = openStore(tx);

      if (!(await store.tryInstanceGate())) {
        throw new ApplyRefusedError({ code: applyErrorCodes.inProgress, detail: applyErrorDetails.restoreRunning });
      }

      if (!(await store.tryCatalogLock())) {
        throw new ApplyRefusedError({ code: applyErrorCodes.inProgress, detail: applyErrorDetails.busy });
      }

      throwIfStopped();

      let expectedHead = expectedHeadVersion;
      let lastFile: Nullable<Committed> = null;

      for (const file of files) {
        lastFile = await applyFile({ expectedHead, file, store });
        expectedHead = lastFile.after;

        if (dryRun) {
          push(toDone(lastFile));
        }
      }

      if (dryRun || lastFile === null) {
        throw new DryRunCompleteError();
      }

      if (!(await guard.recheck())) {
        throw new ApplyRefusedError({ code: applyErrorCodes.unauthorized, detail: applyErrorDetails.unauthorized });
      }

      // From here an abort has no effect: the commit follows.
      throwIfStopped();

      return lastFile;
    };

    try {
      return ok({
        committed: await storage.tenantScoped({
          accessMode: tenantAccessModes.readWrite,
          isolation: tenantIsolationLevels.readCommitted,
          tenant: call.tenant,
          timeoutMs: APPLY_TIMEOUT_MS,
          work
        })
      });
    } catch (error) {
      return nook({ error });
    }
  };

  const apply = async function* apply({
    call,
    guard,
    signal
  }: Parameters<Engine<TenantRef>["apply"]>[0]): AsyncGenerator<ApplyMessage, void> {
    if (!isIssued(call)) {
      yield toErrorMessage({ code: applyErrorCodes.unauthorized, detail: applyErrorDetails.unauthorized });

      return;
    }

    if (signal.aborted) {
      return;
    }

    if (!slots.tryAcquire()) {
      yield toErrorMessage({ code: applyErrorCodes.inProgress, detail: applyErrorDetails.tooManyApplies });

      return;
    }

    const queue = createMessageQueue<ApplyMessage>();
    let stopReason: Nullable<StopReason> = null;
    const stop = (reason: StopReason) => {
      stopReason ??= reason;
    };
    const onAbort = () => stop(stopReasons.signalAborted);
    const deadline = setTimeout(() => stop(stopReasons.timedOut), APPLY_TIMEOUT_MS);

    signal.addEventListener("abort", onAbort, { once: true });

    // Error lines come only after the transaction has settled, so each one follows its rollback.
    const report = ({ error }: { error: unknown }): Nullable<{ error: unknown }> => {
      if (error instanceof ApplyRefusedError) {
        queue.push(toErrorMessage(error));

        return null;
      }

      if (error instanceof ApplyStoppedError) {
        if (stopReason === stopReasons.timedOut) {
          queue.push(toErrorMessage({ code: applyErrorCodes.sessionTimeout, detail: applyErrorDetails.timedOut }));
        }

        return null;
      }

      if (error instanceof DryRunCompleteError) {
        return null;
      }

      if (getErrorCode(error) === dbErrorCodes.queryCanceled) {
        queue.push(toErrorMessage({ code: applyErrorCodes.sessionTimeout, detail: applyErrorDetails.timedOut }));

        return null;
      }

      queue.push(toErrorMessage({ code: applyErrorCodes.internalError, detail: applyErrorDetails.internal }));

      return { error };
    };

    const finished = (async () => {
      const outcome = await settleTransaction({
        call,
        guard,
        isStopped: () => stopReason !== null,
        push: queue.push
      });

      clearTimeout(deadline);
      slots.release();

      const failure = outcome.ok ? null : report(outcome);

      // The commit has resolved, so `done` can no longer be rolled back.
      if (outcome.ok) {
        queue.push(toDone(outcome.committed));
      }

      queue.close();

      return failure;
    })();

    try {
      yield* queue.read();

      const failure = await finished;

      if (failure !== null) {
        throw failure.error;
      }
    } finally {
      stop(stopReasons.readerLeft);
      await finished;
      clearTimeout(deadline);
      signal.removeEventListener("abort", onAbort);
    }
  };

  return apply;
};
