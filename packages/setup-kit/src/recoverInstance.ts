import { hasOwner, INSUFFICIENT_PRIVILEGE, probe, writeSecretFile } from "@thresholdkit/boot";
import { type Composition, recoverOwner } from "@thresholdkit/gateway";
import { type MaintenanceDb, prepareStorage, reconcileModes, trackStates } from "@thresholdkit/postgres";
import { errorCode } from "@thresholdkit/settings";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

import type { SetupComposition } from "./setupInstance";

import { type RecoverProblem, recoverRefusals } from "./recoverProblems";

const FILE_EXISTS = "EEXIST";
const DEADLOCK_DETECTED = "40P01";
// A code of PostgreSQL, such as 57P01, or of the system, such as ECONNRESET. Node.js gives `ERR_...` to a wrong call.
const DATABASE_ERROR_CODE = /^(?:[\dA-Z]{5}|E(?!RR_)[A-Z_]+)$/u;
// What the driver says, without a code, of a connection that is gone.
const LOST_CONNECTION_MESSAGES: ReadonlySet<string> = new Set([
  "Client has encountered a connection error and is not queryable",
  "Client was closed and is not queryable",
  "Connection terminated",
  "Connection terminated due to connection timeout",
  "Connection terminated unexpectedly",
  "timeout exceeded when trying to connect",
  "timeout expired"
]);

// Anything else is a bug, which is thrown on with its stack.
const isDatabaseFailure = (error: unknown) => {
  const code = errorCode(error);

  return code === undefined
    ? error instanceof Error && LOST_CONNECTION_MESSAGES.has(error.message)
    : DATABASE_ERROR_CODE.test(code);
};

// What a recovery reads of a composition: also what owns its scopes.
export type RecoverComposition = Omit<SetupComposition, "modules"> & {
  modules: Composition<unknown, string>["modules"];
  structure: { scopeKinds: readonly string[] };
};

type RecoverResult = SuccessOutput | FailureOutput<{ problem: RecoverProblem }>;

// Why the database is not one to recover on, or null. It changes nothing. Its tables have to be those of this version:
// an older code would leave behind what a newer one lets a key own.
const checkDatabase = async ({
  composition: { tenancy, tracks },
  db
}: {
  composition: RecoverComposition;
  db: MaintenanceDb;
}): Promise<Nullable<RecoverProblem>> => {
  if (!(await hasOwner(db))) {
    return { code: recoverRefusals.notBootstrapped };
  }

  const prepared = await prepareStorage({
    components: tracks,
    db,
    mode: reconcileModes.check,
    scoping: tenancy.scoping
  });

  if (!prepared.ok) {
    return prepared.code === recoverRefusals.migrationsPending
      ? { code: recoverRefusals.migrationsPending, tracks: prepared.tracks }
      : {
          cause: prepared.cause,
          code: recoverRefusals.storageRefused,
          refusal: prepared.code,
          tracks: prepared.tracks
        };
  }

  return match(prepared)
    .returnType<Nullable<RecoverProblem>>()
    .with({ state: trackStates.current }, () => null)
    .with({ state: trackStates.databaseAhead }, () => ({ code: recoverRefusals.databaseAhead }))
    .with({ state: trackStates.codeAhead, tracks: P.select() }, (reports) => ({
      code: recoverRefusals.migrationsPending,
      tracks: reports.map(({ track }) => track)
    }))
    .exhaustive();
};

// Runs `recoverOwner` with the new key going to `keyFile`, and says what came of it.
const recoverToFile = async ({
  composition,
  db,
  keyFile,
  report,
  revokeOthers
}: {
  composition: RecoverComposition;
  db: MaintenanceDb;
  keyFile: string;
  report: (line: string) => void;
  revokeOthers: boolean;
}): Promise<RecoverResult> => {
  const writeFailures: unknown[] = [];
  // From then on a failure may be one of the commit, whose answer can be lost.
  const written: string[] = [];

  try {
    const recovered = await recoverOwner({
      composition,
      db,
      deliver: async (key) => {
        try {
          await writeSecretFile({ content: key, path: keyFile });
        } catch (error) {
          writeFailures.push(error);
          throw error;
        }

        written.push(keyFile);
      },
      revokeOthers
    });

    if (!recovered.ok) {
      return match(recovered.code)
        .returnType<RecoverResult>()
        .with(recoverRefusals.notBootstrapped, (code) => nook({ problem: { code } }))
        .with(recoverRefusals.ownershipBusy, (code) => nook({ problem: { code } }))
        .exhaustive();
    }

    report(`Recovered the owner. Its key is in ${keyFile}`);
    report(`Scopes moved to it: ${recovered.transferred.length}. Keys revoked: ${recovered.revoked.length}.`);
    report("Running servers keep running, and need no restart.");

    if (revokeOthers) {
      report("Keys that are bound or own scopes only below the instance still work, also those a leaked key made.");
    }

    return ok();
  } catch (error) {
    if (written.length > 0) {
      return nook({ problem: { cause: error, code: recoverRefusals.commitFailed, keyFile } });
    }

    if (writeFailures.includes(error)) {
      return nook({
        problem:
          errorCode(error) === FILE_EXISTS
            ? { code: recoverRefusals.keyFileInTheWay, keyFile }
            : { cause: error, code: recoverRefusals.keyNotWritten, keyFile }
      });
    }

    throw error;
  }
};

// Makes a new key the owner of the instance, writes it to `keyFile` and moves to it what the old owner held. It does not
// migrate, grant or create a first owner. `db` logs in as the owner of the tables.
export const recoverInstance = async (call: Parameters<typeof recoverToFile>[0]): Promise<RecoverResult> => {
  const reached = await probe(call.db);

  if (!reached.ok) {
    return nook({ problem: { cause: reached.cause, code: recoverRefusals.databaseUnreachable } });
  }

  try {
    const refusal = await checkDatabase(call);

    return refusal === null ? await recoverToFile(call) : nook({ problem: refusal });
  } catch (error) {
    if (!isDatabaseFailure(error)) {
      throw error;
    }

    const code = errorCode(error);

    // Nothing was written, so the transaction was rolled back, or none was started.
    if (code === INSUFFICIENT_PRIVILEGE) {
      return nook({ problem: { code: recoverRefusals.loginNotOwner } });
    }

    return nook({
      problem:
        code === DEADLOCK_DETECTED
          ? { code: recoverRefusals.deadlock }
          : { cause: error, code: recoverRefusals.recoveryFailed }
    });
  }
};
