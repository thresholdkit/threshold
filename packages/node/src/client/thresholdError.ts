import type { UnionOf } from "@thresholdkit/utilities";

export const thresholdErrorCodes = {
  unknownGrant: "unknown_grant"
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
