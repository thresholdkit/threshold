import { grantTypes, numberValueTypes } from "@thresholdkit/domain";
import { type CatalogGrant, type Op, normalizeGrant } from "@thresholdkit/migration-protocol";
import { P, match } from "ts-pattern";

import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

import { toStoredGrantType } from "./storedGrantType";

const FIRST_REVISION = 1;
// PostgreSQL takes at most this many parameters in a statement, and each option row has two.
const MAX_STATEMENT_PARAMETERS = 65_535;
const PARAMETERS_PER_OPTION = 2;
const OPTIONS_PER_INSERT = Math.floor(MAX_STATEMENT_PARAMETERS / PARAMETERS_PER_OPTION);

// A revision fills the bounds of its own kind of number, and the options of an enum.
const toRevisionContent = (grant: CatalogGrant) =>
  match(grant)
    .with({ type: grantTypes.boolean }, () => ({ bounds: {}, options: [] }))
    .with({ type: grantTypes.number, valueType: numberValueTypes.integer }, ({ max, min }) => ({
      bounds: { number_integer_max: max, number_integer_min: min },
      options: []
    }))
    .with({ type: grantTypes.number, valueType: numberValueTypes.decimal }, ({ max, min }) => ({
      bounds: { number_decimal_max: max, number_decimal_min: min },
      options: []
    }))
    .with({ options: P.select(), type: P.union(grantTypes.enum, grantTypes.enumSet) }, (options) => ({
      bounds: {},
      options
    }))
    .exhaustive();

export const writeGrantCreate = async ({
  op: { description, key, spec },
  tx,
  version
}: {
  op: Op;
  tx: TenantTransaction<EngineDB>;
  version: number;
}) => {
  const grant = normalizeGrant(spec);
  const grantType = toStoredGrantType(grant);
  const { bounds, options } = toRevisionContent(grant);
  const definition = await tx
    .insertInto("grant_defs")
    .values({ key, type: grantType })
    .returning("id")
    .executeTakeFirstOrThrow();
  const revision = await tx
    .insertInto("grant_def_revisions")
    .values({
      ...bounds,
      description,
      grant_def_id: definition.id,
      grant_type: grantType,
      revision: FIRST_REVISION
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (let start = 0; start < options.length; start += OPTIONS_PER_INSERT) {
    const batch = options.slice(start, start + OPTIONS_PER_INSERT);

    await tx
      .insertInto("grant_def_enum_values")
      .values(batch.map((value) => ({ grant_def_revision_id: revision.id, value })))
      .execute();
  }

  await tx
    .insertInto("catalog_version_grants")
    .values({ catalog_version: version, grant_def_id: definition.id, grant_def_revision_id: revision.id })
    .execute();
};
