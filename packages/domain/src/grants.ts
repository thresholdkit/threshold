import type { UnionOf } from "@thresholdkit/utilities";

export const grantTypes = {
  boolean: "boolean",
  enum: "enum",
  enumSet: "enumSet",
  number: "number"
} as const;

export type GrantType = UnionOf<typeof grantTypes>;

export const numberValueTypes = {
  decimal: "decimal",
  integer: "integer"
} as const;

export type NumberValueType = UnionOf<typeof numberValueTypes>;
