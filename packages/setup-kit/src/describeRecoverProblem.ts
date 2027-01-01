import { describeCause, describeKeyNotWritten } from "@thresholdkit/boot";
import { type ConfigProblem, settingNames } from "@thresholdkit/settings";
import { match, P } from "ts-pattern";

import { describeProblem } from "./describeProblem";
import { type RecoverProblem, recoverRefusals } from "./recoverProblems";

// The argument that stands in for the answer of a person.
export const CONFIRM_ARGUMENT = "yes";

// `source` names the settings that the maintenance connection came from. Only where a message says so was nothing
// changed: after a failed commit nobody knows.
export const describeRecoverProblem = ({ problem, source }: { problem: RecoverProblem; source: string }) =>
  match(problem)
    .returnType<ConfigProblem>()
    .with({ code: recoverRefusals.commitFailed }, ({ cause, code, keyFile }) => ({
      message: `the commit failed after the new key was written here: ${describeCause(cause)}: ${code}. The recovery may or may not have happened, so keep the file and try its key. If a server refuses that key, the owner is as before: move the file away and run the recovery again.`,
      setting: keyFile
    }))
    .with({ code: recoverRefusals.confirmationRequired }, () => ({
      message: `is required where there is no terminal to ask on: ${recoverRefusals.confirmationRequired}. Nothing was changed.`,
      setting: `--${CONFIRM_ARGUMENT}`
    }))
    .with({ code: recoverRefusals.databaseAhead }, () => ({
      message: `the database is newer than this version: ${recoverRefusals.databaseAhead}. Run the recovery with the version that migrated it. Nothing was changed.`,
      setting: source
    }))
    // The same words as of the setup.
    .with({ code: recoverRefusals.databaseUnreachable }, (unreachable) =>
      describeProblem({ problem: unreachable, source })
    )
    .with({ code: recoverRefusals.deadlock }, () => ({
      message:
        "the database ended the recovery to break a deadlock (40P01). Nothing was changed. Run the recovery again.",
      setting: source
    }))
    .with({ code: recoverRefusals.keyFileInTheWay }, ({ code, keyFile }) => ({
      message: `is in the way, and a recovery never replaces a file: ${code}. It may hold a key that you need, so move it elsewhere. Nothing was changed.`,
      setting: keyFile
    }))
    .with({ code: recoverRefusals.keyNotWritten }, ({ cause, keyFile }) => ({
      message: `${describeKeyNotWritten(cause)} The owner is as before, and a file at that path holds no working key.`,
      setting: keyFile
    }))
    .with({ code: recoverRefusals.loginNotOwner }, () => ({
      message: `a login to which row level security applies cannot recover the owner: ${recoverRefusals.loginNotOwner}. Set it to the login that owns the tables. Nothing was changed.`,
      setting: settingNames.databaseMaintenanceUrl
    }))
    .with({ code: recoverRefusals.migrationsPending }, ({ code, tracks }) => ({
      message: `the database has migrations to run: ${code} (${tracks.join(", ")}). Run the setup of this version first. Nothing was changed.`,
      setting: source
    }))
    .with({ code: recoverRefusals.notBootstrapped }, () => ({
      message: `the instance has no owner yet: ${recoverRefusals.notBootstrapped}. Run the setup, which creates the first one. Nothing was changed.`,
      setting: source
    }))
    .with({ code: recoverRefusals.ownershipBusy }, () => ({
      message: `ownership changed while this ran: ${recoverRefusals.ownershipBusy}. Nothing was changed. Run the recovery again.`,
      setting: source
    }))
    .with({ cause: P.select(), code: recoverRefusals.recoveryFailed }, (cause) => ({
      message: `the recovery failed: ${describeCause(cause)}. Nothing was changed.`,
      setting: source
    }))
    .with({ code: recoverRefusals.storageRefused }, ({ cause, refusal, tracks }) => ({
      message: `the database was refused: ${refusal} (${tracks.join(", ")})${cause === undefined ? "" : `: ${describeCause(cause)}`}. Nothing was changed.`,
      setting: source
    }))
    .exhaustive();
