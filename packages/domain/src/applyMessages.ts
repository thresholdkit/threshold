import type { UnionOf } from "@thresholdkit/shared-utilities/types";

// Objects rather than arrays: UnionOf indexes every key, which on an array would also include `length` and methods.

export const applyMessageTypes = {
  done: "done",
  error: "error",
  ready: "ready",
  result: "result"
} as const;

export type ApplyMessageType = UnionOf<typeof applyMessageTypes>;

export const applyErrorCodes = {
  alreadyApplied: "alreadyApplied",
  alreadyExists: "alreadyExists",
  checksumMismatch: "checksumMismatch",
  headMismatch: "headMismatch",
  inProgress: "inProgress",
  internalError: "internalError",
  invalidConfiguration: "invalidConfiguration",
  outOfOrder: "outOfOrder",
  sessionTimeout: "sessionTimeout",
  unauthorized: "unauthorized",
  unknownReference: "unknownReference"
} as const;

export type ApplyErrorCode = UnionOf<typeof applyErrorCodes>;

export const doneStatuses = {
  success: "success",
  warning: "warning"
} as const;
