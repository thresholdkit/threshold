import type { Nullable, UnionOf } from "@thresholdkit/utilities";

export const thresholdErrorCodes = {
  emptyCondition: "empty_condition",
  grantChanged: "grant_changed",
  grantMissing: "grant_missing",
  impossibleCondition: "impossible_condition",
  invalidBound: "invalid_bound",
  invalidCondition: "invalid_condition",
  invalidResponse: "invalid_response",
  invalidSetting: "invalid_setting",
  unknownGrant: "unknown_grant",
  unknownOption: "unknown_option",
  unreachable: "unreachable"
} as const satisfies Record<string, Lowercase<string>>;

// A refusal of the server keeps the server's own code, which can be one that this version does not know. The
// intersection keeps TypeScript from widening the union to `string`, so the codes of the client still complete.
export type ThresholdErrorCode = UnionOf<typeof thresholdErrorCodes> | (string & Record<never, never>);

export class ThresholdError extends Error {
  readonly code: ThresholdErrorCode;
  /** The id of the request on the server, or null when no answer carried one. */
  readonly requestId: Nullable<string>;
  /** The HTTP status of the answer, or null when there was none. */
  readonly status: Nullable<number>;

  constructor({
    cause,
    code,
    message,
    requestId = null,
    status = null
  }: {
    /** The code of the network error, such as `ECONNREFUSED`. */
    cause?: Readonly<{ code: string }>;
    code: ThresholdErrorCode;
    message: string;
    requestId?: Nullable<string>;
    status?: Nullable<number>;
  }) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "ThresholdError";
    this.code = code;
    this.requestId = requestId;
    this.status = status;
  }
}
