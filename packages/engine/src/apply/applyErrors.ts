import type { ApplyMessage } from "@thresholdkit/migration-protocol";

import { applyMessageTypes } from "@thresholdkit/domain";

import { getErrorConstraint } from "../database/pgErrors";

// Everything an `error` message says.
export type ErrorRefusal = Omit<Extract<ApplyMessage, { type: "error" }>, "type">;

export const applyErrorDetails = {
  busy: "Another migration is running",
  dataFault: "The database refuses a value of the migration",
  internal: "The migration failed unexpectedly",
  restoreRunning: "A restore is running; retry shortly",
  timedOut: "The migration took too long",
  tooManyApplies: "Too many migrations are running on this instance; retry",
  unauthorized: "This call is not authorized"
} as const;

// Names the constraint only: the message of the database can hold values.
export const toDataFaultDetail = (error: unknown) => {
  const constraint = getErrorConstraint(error);

  return constraint === null ? applyErrorDetails.dataFault : `The migration breaks the constraint ${constraint}`;
};

export const toErrorMessage = (refusal: ErrorRefusal) =>
  ({ ...refusal, type: applyMessageTypes.error }) satisfies ApplyMessage;
