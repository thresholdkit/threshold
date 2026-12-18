import type { ApplyMessage } from "@thresholdkit/migration-protocol";

import { type ApplyErrorCode, applyMessageTypes } from "@thresholdkit/domain";

export const applyErrorDetails = {
  busy: "Another migration is running",
  internal: "The migration failed unexpectedly",
  restoreRunning: "A restore is running; retry shortly",
  timedOut: "The migration took too long",
  tooManyApplies: "Too many migrations are running on this instance; retry",
  unauthorized: "This call is not authorized"
} as const;

export const toErrorMessage = ({ code, detail }: { code: ApplyErrorCode; detail: string }) =>
  ({ code, detail, type: applyMessageTypes.error }) satisfies ApplyMessage;
