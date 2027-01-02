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

export const GRANT_KEY_MIN_LENGTH = 2;
export const GRANT_KEY_MAX_LENGTH = 100;
export const GRANT_OPTION_MIN_LENGTH = 1;
export const GRANT_OPTION_MAX_LENGTH = 100;
// What a grant key and an option of an enum grant are made of.
export const GRANT_NAME_PATTERN = /^[a-zA-Z0-9._:-]+$/;
export const GRANT_DESCRIPTION_MAX_LENGTH = 200;
export const GRANT_DECIMAL_SCALE = 2;
