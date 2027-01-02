import type { ApplyMessage, ProtocolIssue } from "@thresholdkit/migration-protocol";

import { applyErrorCodes, applyMessageTypes, doneStatuses } from "@thresholdkit/domain";
import {
  type FailureOutput,
  MINUTE,
  type Nullable,
  type SuccessOutput,
  type UnionOf,
  nook,
  ok,
  toSafeListener
} from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";

import type { ApplyOp } from "../catalog/applyOp";
import type { EngineDB } from "../database/engineDb";
import type { ApplyCommand } from "../runtime/engineCommand";
import type { ApplyFile, ApplyStore } from "./applyStore";

import { dbErrorCodes, getErrorCode, isDataFault } from "../database/pgErrors";
import { type ApplyGuard, type Authorized, type Engine, MAX_ACTIVE_APPLIES } from "../runtime/engine";
import {
  type EngineStorage,
  type TenantTransaction,
  tenantAccessModes,
  tenantIsolationLevels
} from "../runtime/storagePort";
import { type ErrorRefusal, applyErrorDetails, toDataFaultDetail, toErrorMessage } from "./applyErrors";
import { createApplySlots } from "./applySlots";
import { checkBegin, headOf } from "./checkBegin";
import { checkSteps } from "./checkSteps";
import { createMessageQueue } from "./messageQueue";

const APPLY_TIMEOUT_MINUTES = 10;

export const APPLY_TIMEOUT_MS = APPLY_TIMEOUT_MINUTES * MINUTE;

const VERSION_INCREMENT = 1;

const stopReasons = {
  readerLeft: "readerLeft",
  signalAborted: "signalAborted",
  timedOut: "timedOut"
} as const;

type StopReason = UnionOf<typeof stopReasons>;

type Committed = {
  after: number;
  agreement: string;
  before: Nullable<number>;
  ops: number;
  startedAt: number;
  warnings: ProtocolIssue[];
};

const toDone = ({ after, agreement, before, ops, startedAt, warnings }: Committed) =>
  ({
    after,
    agreement,
    before,
    report: { durationMs: performance.now() - startedAt, ops },
    status: warnings.length === 0 ? doneStatuses.success : doneStatuses.warning,
    type: applyMessageTypes.done,
    warnings
  }) satisfies ApplyMessage;

// Only `applied` is a success, so the storage commits nothing else, a dry run included.
const applyOutcomeKinds = {
  applied: "applied",
  dryRun: "dryRun",
  failed: "failed",
  refused: "refused",
  stopped: "stopped"
} as const;

type Applied = SuccessOutput<Committed & { kind: typeof applyOutcomeKinds.applied }>;
type DryRun = FailureOutput<{ kind: typeof applyOutcomeKinds.dryRun }>;
type Refused = FailureOutput<{ kind: typeof applyOutcomeKinds.refused; refusal: ErrorRefusal }>;
type Stopped = FailureOutput<{ kind: typeof applyOutcomeKinds.stopped }>;
type Failed = FailureOutput<{ error: unknown; kind: typeof applyOutcomeKinds.failed }>;
type WorkOutcome = Applied | DryRun | Refused | Stopped;
type ApplyOutcome = WorkOutcome | Failed;

const refused = (refusal: ErrorRefusal): Refused => nook({ kind: applyOutcomeKinds.refused, refusal });

const stopped = (): Stopped => nook({ kind: applyOutcomeKinds.stopped });

const ofOp = ({ id, issues }: { id: number; issues: ReadonlyArray<ProtocolIssue> }) =>
  issues.map((issue) => ({ ...issue, opId: id }));

// A write that the data makes impossible refuses the migration; any other error is thrown on.
const refuseDataFault = async ({
  at,
  write
}: {
  at: Pick<ErrorRefusal, "id">;
  write: () => Promise<void>;
}): Promise<Refused | SuccessOutput> => {
  try {
    await write();

    return ok();
  } catch (error) {
    if (!isDataFault(error)) {
      throw error;
    }

    return refused({ ...at, code: applyErrorCodes.invalidConfiguration, detail: toDataFaultDetail(error) });
  }
};

type UnexpectedFailure = { error: unknown };

type StopControl = {
  isStopped: () => boolean;
  reason: () => Nullable<StopReason>;
  setFailure: (failure: Nullable<UnexpectedFailure>) => void;
  stop: (reason: StopReason) => void;
  // Hands the failure to the one caller that rethrows it.
  takeFailure: () => Nullable<UnexpectedFailure>;
  whenStopped: Promise<void>;
};

const createStopControl = (): StopControl => {
  const { promise, resolve } = Promise.withResolvers<void>();
  let stopReason: Nullable<StopReason> = null;
  let failure: Nullable<UnexpectedFailure> = null;

  return {
    isStopped: () => stopReason !== null,
    reason: () => stopReason,
    setFailure: (next) => {
      failure = next;
    },
    stop: (reason) => {
      stopReason ??= reason;
      resolve();
    },
    takeFailure: () => {
      const taken = failure;

      failure = null;

      return taken;
    },
    whenStopped: promise
  };
};

export const createApply = <TenantRef>({
  applyOp,
  isIssued,
  openStore,
  storage
}: {
  applyOp: ApplyOp;
  isIssued: (call: object) => boolean;
  openStore: (tx: TenantTransaction<EngineDB>) => ApplyStore;
  storage: EngineStorage<TenantRef>;
}): Engine<TenantRef>["apply"] => {
  const slots = createApplySlots({ max: MAX_ACTIVE_APPLIES });

  // The recheck is the one call that is not a database call: nothing bounds it, so a stop must leave it.
  // Database calls are not raced. A query in flight finishes before the rollback, and statement_timeout and
  // the pool's connection timeout already bound it. Promise.race handles the loser, so a recheck that rejects
  // after the stop won is not an unhandled rejection.
  const checkPermission = async ({
    guard,
    stop
  }: {
    guard: ApplyGuard;
    stop: StopControl;
  }): Promise<Refused | Stopped | SuccessOutput> => {
    const left = stop.whenStopped.then(() => false as const);
    const authorized = await Promise.race([guard.recheck(), left]);

    if (stop.isStopped()) {
      return stopped();
    }

    return authorized ? ok() : refused({ code: applyErrorCodes.unauthorized, detail: applyErrorDetails.unauthorized });
  };

  // Never rejects: the outcome is data, so no caller path leaves an unhandled rejection.
  const settleTransaction = async ({
    call,
    guard,
    push,
    stop
  }: {
    call: Authorized<ApplyCommand, TenantRef>;
    guard: ApplyGuard;
    push: (message: ApplyMessage) => void;
    stop: StopControl;
  }): Promise<ApplyOutcome> => {
    const { request } = call.command;

    const applyFile = async ({
      agreed,
      expectedHead,
      file,
      store
    }: {
      agreed: Nullable<string>;
      expectedHead: Nullable<number>;
      file: ApplyFile;
      store: ApplyStore;
    }): Promise<Applied | Refused | Stopped> => {
      const startedAt = performance.now();
      const ledger = await store.readLedger();
      const before = headOf(ledger);
      const check = checkBegin({ expectedHeadVersion: expectedHead, file, ledger });

      if (!check.ok) {
        return refused({ code: check.code, detail: check.detail });
      }

      // All steps of the file, before the first write.
      const steps = await checkSteps({ agreed, file, ledger });

      if (!steps.ok) {
        const { ok: _refused, ...refusal } = steps;

        return refused(refusal);
      }

      const after = (before ?? 0) + VERSION_INCREMENT;

      await store.openVersion({
        carryFrom: before,
        checksum: file.checksum,
        migrationName: file.migration,
        version: after
      });

      let catalog = await store.readCatalog({ version: after });

      if (stop.isStopped()) {
        return stopped();
      }

      push({ headVersion: before, type: applyMessageTypes.ready });

      const warnings: ProtocolIssue[] = [];

      for (const { id, op } of file.ops) {
        const output = applyOp({ catalog, op });

        if (!output.ok) {
          const { ok: _refused, issues, ...refusal } = output;

          return refused({ ...refusal, id, ...(issues && { issues: ofOp({ id, issues }) }) });
        }

        const written = await refuseDataFault({ at: { id }, write: () => store.writeOp({ op, version: after }) });

        if (stop.isStopped()) {
          return stopped();
        }

        if (!written.ok) {
          return written;
        }

        const opWarnings = ofOp({ id, issues: output.warnings });

        ({ catalog } = output);
        warnings.push(...opWarnings);
        push({ id, type: applyMessageTypes.result, warnings: opWarnings });
      }

      const settled = await refuseDataFault({ at: {}, write: () => store.settleConstraints() });

      if (stop.isStopped()) {
        return stopped();
      }

      if (!settled.ok) {
        return settled;
      }

      const { agreement } = steps;

      return ok({
        after,
        agreement,
        before,
        kind: applyOutcomeKinds.applied,
        ops: file.ops.length,
        startedAt,
        warnings
      });
    };

    const applyDryRun = async ({
      files,
      store
    }: {
      files: ReadonlyArray<ApplyFile>;
      store: ApplyStore;
    }): Promise<DryRun | Refused | Stopped> => {
      let expectedHead = request.expectedHeadVersion;

      for (const file of files) {
        const applied = await applyFile({ agreed: null, expectedHead, file, store });

        if (!applied.ok) {
          return applied;
        }

        expectedHead = applied.after;
        push(toDone(applied));
      }

      return nook({ kind: applyOutcomeKinds.dryRun });
    };

    const work = async (tx: TenantTransaction<EngineDB>): Promise<WorkOutcome> => {
      const store = openStore(tx);

      if (!(await store.tryInstanceGate())) {
        return refused({ code: applyErrorCodes.inProgress, detail: applyErrorDetails.restoreRunning });
      }

      if (!(await store.tryCatalogLock())) {
        return refused({ code: applyErrorCodes.inProgress, detail: applyErrorDetails.busy });
      }

      if (stop.isStopped()) {
        return stopped();
      }

      // The request is read after the caller is admitted, which can take long, so ask again before anything is sent.
      // Under the catalog lock only one apply takes the second connection that this needs.
      const admitted = await checkPermission({ guard, stop });

      if (!admitted.ok) {
        return admitted;
      }

      if (request.dryRun) {
        return applyDryRun({ files: request.files, store });
      }

      // A real request carries exactly one file: the request schema makes it a one-element tuple.
      const [file] = request.files;
      const applied = await applyFile({
        agreed: file.agreement,
        expectedHead: request.expectedHeadVersion,
        file,
        store
      });

      if (!applied.ok) {
        return applied;
      }

      const permitted = await checkPermission({ guard, stop });

      // From here an abort has no effect: the commit follows.
      return permitted.ok ? applied : permitted;
    };

    try {
      return await storage.tenantScoped({
        accessMode: tenantAccessModes.readWrite,
        isolation: tenantIsolationLevels.readCommitted,
        tenant: call.tenant,
        timeoutMs: APPLY_TIMEOUT_MS,
        work
      });
    } catch (error) {
      return nook({ error, kind: applyOutcomeKinds.failed });
    }
  };

  const run = async function* run({
    call,
    guard,
    onFailure,
    signal,
    stop
  }: Parameters<Engine<TenantRef>["apply"]>[0] & { stop: StopControl }): AsyncGenerator<ApplyMessage, void> {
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
    const onAbort = () => stop.stop(stopReasons.signalAborted);
    const deadline = setTimeout(() => stop.stop(stopReasons.timedOut), APPLY_TIMEOUT_MS);

    signal.addEventListener("abort", onAbort, { once: true });

    const reportError = (error: unknown): Nullable<UnexpectedFailure> => {
      if (getErrorCode(error) === dbErrorCodes.queryCanceled) {
        queue.push(toErrorMessage({ code: applyErrorCodes.sessionTimeout, detail: applyErrorDetails.timedOut }));

        return null;
      }

      queue.push(toErrorMessage({ code: applyErrorCodes.internalError, detail: applyErrorDetails.internal }));

      return { error };
    };

    // Called once the transaction has settled, so an error line follows its rollback and `done` its commit.
    const report = (outcome: ApplyOutcome) =>
      match(outcome)
        .returnType<Nullable<UnexpectedFailure>>()
        .with({ kind: applyOutcomeKinds.applied }, (applied) => {
          queue.push(toDone(applied));

          return null;
        })
        .with({ kind: applyOutcomeKinds.refused, refusal: P.select() }, (refusal) => {
          queue.push(toErrorMessage(refusal));

          return null;
        })
        .with({ kind: applyOutcomeKinds.stopped }, () => {
          if (stop.reason() === stopReasons.timedOut) {
            queue.push(toErrorMessage({ code: applyErrorCodes.sessionTimeout, detail: applyErrorDetails.timedOut }));
          }

          return null;
        })
        // A dry run has sent its `done` for each file already.
        .with({ kind: applyOutcomeKinds.dryRun }, () => null)
        .with({ error: P.select(), kind: applyOutcomeKinds.failed }, reportError)
        .exhaustive();

    const finished = (async () => {
      const outcome = await settleTransaction({ call, guard, push: queue.push, stop });

      clearTimeout(deadline);
      slots.release();

      const failure = report(outcome);

      queue.close();

      if (failure !== null && onFailure) {
        toSafeListener(onFailure)(failure.error);
      }

      return failure;
    })();

    try {
      yield* queue.read();
    } finally {
      stop.stop(stopReasons.readerLeft);
      stop.setFailure(await finished);
      clearTimeout(deadline);
      signal.removeEventListener("abort", onAbort);
    }

    const failure = stop.takeFailure();

    if (failure !== null) {
      throw failure.error;
    }
  };

  // return() and throw() stop the work before they queue behind a pending next(); the generator alone
  // would serve them only after it.
  return (args) => ({
    [Symbol.asyncIterator]: () => {
      const stop = createStopControl();
      const generator = run({ ...args, stop });

      return {
        next: () => generator.next(),
        // An unexpected error while the reader leaves surfaces here, so the caller can log it.
        return: async (value) => {
          stop.stop(stopReasons.readerLeft);

          const result = await generator.return(value);
          const failure = stop.takeFailure();

          if (failure !== null) {
            throw failure.error;
          }

          return result;
        },
        throw: (reason) => {
          stop.stop(stopReasons.readerLeft);

          return generator.throw(reason);
        }
      } satisfies AsyncIterator<ApplyMessage, void>;
    }
  });
};
