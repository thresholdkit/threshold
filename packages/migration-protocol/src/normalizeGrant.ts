import { grantTypes } from "@thresholdkit/domain";
import { P, match } from "ts-pattern";

import type { CatalogGrant } from "./catalog";
import type { GrantSpec } from "./ops";

// The grant as a catalog read answers it: an unset bound is null, and options are sorted by code unit.
export const normalizeGrant = (spec: GrantSpec) =>
  match(spec)
    .returnType<CatalogGrant>()
    .with({ type: grantTypes.boolean }, () => ({ type: grantTypes.boolean }))
    .with({ type: grantTypes.number }, ({ max = null, min = null, type, valueType }) => ({ max, min, type, valueType }))
    .with({ type: P.union(grantTypes.enum, grantTypes.enumSet) }, ({ options, type }) => ({
      options: options.toSorted(),
      type
    }))
    .exhaustive();
