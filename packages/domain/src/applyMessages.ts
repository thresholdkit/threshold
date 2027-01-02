import type { UnionOf } from "@thresholdkit/utilities";

export const applyMessageTypes = {
  done: "done",
  error: "error",
  ready: "ready",
  result: "result"
} as const;

export type ApplyMessageType = UnionOf<typeof applyMessageTypes>;

export const applyErrorCodes = {
  alreadyApplied: "already_applied",
  alreadyExists: "already_exists",
  checksumMismatch: "checksum_mismatch",
  headMismatch: "head_mismatch",
  inProgress: "in_progress",
  internalError: "internal_error",
  invalidConfiguration: "invalid_configuration",
  outOfOrder: "out_of_order",
  sessionTimeout: "session_timeout",
  stepMismatch: "step_mismatch",
  unauthorized: "unauthorized",
  unknownReference: "unknown_reference"
} as const satisfies Record<string, Lowercase<string>>;

export type ApplyErrorCode = UnionOf<typeof applyErrorCodes>;

export const doneStatuses = {
  success: "success",
  warning: "warning"
} as const;
