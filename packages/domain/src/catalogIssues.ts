import type { UnionOf } from "@thresholdkit/utilities";

export const catalogIssueCodes = {
  descriptionTooLong: "description_too_long",
  duplicateOption: "duplicate_option",
  emptyOptions: "empty_options",
  invalidBounds: "invalid_bounds",
  invalidKey: "invalid_key",
  invalidOption: "invalid_option"
} as const satisfies Record<string, Lowercase<string>>;

export type CatalogIssueCode = UnionOf<typeof catalogIssueCodes>;

// The `reason` parameter of an `invalid_bounds` issue.
export const boundsProblems = {
  minAboveMax: "min_above_max",
  notInteger: "not_integer",
  notSafe: "not_safe",
  tooManyDecimals: "too_many_decimals"
} as const satisfies Record<string, Lowercase<string>>;

export type BoundsProblem = UnionOf<typeof boundsProblems>;
