import type { UnionOf } from "@thresholdkit/utilities";

export const thresholdErrorCodes = {
  emptyCondition: "empty_condition",
  impossibleCondition: "impossible_condition",
  invalidBound: "invalid_bound",
  invalidCondition: "invalid_condition",
  unknownGrant: "unknown_grant",
  unknownOption: "unknown_option"
} as const satisfies Record<string, Lowercase<string>>;

export type ThresholdErrorCode = UnionOf<typeof thresholdErrorCodes>;

export class ThresholdError extends Error {
  readonly code: ThresholdErrorCode;

  constructor({ code, message }: { code: ThresholdErrorCode; message: string }) {
    super(message);
    this.name = "ThresholdError";
    this.code = code;
  }
}
