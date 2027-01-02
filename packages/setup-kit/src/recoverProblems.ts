import type { ReadonlyList } from "@thresholdkit/utilities";

import { bootRefusals } from "@thresholdkit/boot";
import { storageRefusals } from "@thresholdkit/postgres";

import { setupRefusals } from "./setupProblems";

export const recoverRefusals = {
  commitFailed: "commit_failed",
  confirmationRequired: "confirmation_required",
  databaseAhead: "database_ahead",
  databaseUnreachable: setupRefusals.databaseUnreachable,
  deadlock: "deadlock",
  keyFileInTheWay: bootRefusals.keyFileInTheWay,
  keyNotWritten: bootRefusals.keyNotWritten,
  loginNotOwner: bootRefusals.loginNotOwner,
  migrationsPending: storageRefusals.migrationsPending,
  notBootstrapped: bootRefusals.notBootstrapped,
  ownershipBusy: "ownership_busy",
  recoveryFailed: "recovery_failed",
  storageRefused: "storage_refused"
} as const;

export type RecoverProblem =
  | { code: typeof recoverRefusals.commitFailed; cause: unknown; keyFile: string }
  | { code: typeof recoverRefusals.confirmationRequired }
  | { code: typeof recoverRefusals.databaseAhead }
  | { code: typeof recoverRefusals.databaseUnreachable; cause: unknown }
  | { code: typeof recoverRefusals.deadlock }
  | { code: typeof recoverRefusals.keyFileInTheWay; keyFile: string }
  | { code: typeof recoverRefusals.keyNotWritten; cause: unknown; keyFile: string }
  | { code: typeof recoverRefusals.loginNotOwner }
  | { code: typeof recoverRefusals.migrationsPending; tracks: ReadonlyList<string> }
  | { code: typeof recoverRefusals.notBootstrapped }
  | { code: typeof recoverRefusals.ownershipBusy }
  | { code: typeof recoverRefusals.recoveryFailed; cause: unknown }
  | { code: typeof recoverRefusals.storageRefused; cause: unknown; refusal: string; tracks: ReadonlyList<string> };
