import type { CatalogGrant } from "@thresholdkit/migration-protocol";

import { type NumberValueType, type GrantType, grantTypes, numberValueTypes } from "@thresholdkit/domain";
import { P, match } from "ts-pattern";

import type { EngineDB } from "../database/engineDb";

export type StoredGrantType = EngineDB["grant_def_revisions"]["grant_type"];

type CatalogGrantType =
  | { type: Exclude<GrantType, typeof grantTypes.number> }
  | { type: typeof grantTypes.number; valueType: NumberValueType };

// Storage keeps each kind of number as a type of its own.
export const catalogGrantTypes = {
  boolean: { type: grantTypes.boolean },
  decimal: { type: grantTypes.number, valueType: numberValueTypes.decimal },
  enum: { type: grantTypes.enum },
  enumSet: { type: grantTypes.enumSet },
  integer: { type: grantTypes.number, valueType: numberValueTypes.integer }
} as const satisfies Record<StoredGrantType, CatalogGrantType>;

// The way back: a kind of number is stored under the name of its value type.
export const toStoredGrantType = (grant: CatalogGrant) =>
  match(grant)
    .returnType<StoredGrantType>()
    .with({ type: grantTypes.number, valueType: P.select() }, (valueType) => valueType)
    .with({ type: P.select(P.union(grantTypes.boolean, grantTypes.enum, grantTypes.enumSet)) }, (type) => type)
    .exhaustive();
