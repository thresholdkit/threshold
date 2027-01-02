import type { CatalogGrant, CatalogResponse } from "@thresholdkit/migration-protocol";
import type { Nullable } from "@thresholdkit/utilities";

import { grantTypes } from "@thresholdkit/domain";
import { P, match } from "ts-pattern";

import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

import { type StoredGrantType, catalogGrantTypes } from "./storedGrantType";

export type CatalogModel = Omit<CatalogResponse, "version">;

type StoredGrant = { grantType: StoredGrantType; max: Nullable<number>; min: Nullable<number>; options: string[] };

const toCatalogGrant = ({ grantType, max, min, options }: StoredGrant) =>
  match(catalogGrantTypes[grantType])
    .returnType<CatalogGrant>()
    .with({ type: grantTypes.boolean }, () => ({ type: grantTypes.boolean }))
    .with({ type: grantTypes.number }, ({ type, valueType }) => ({ max, min, type, valueType }))
    // Sorted here, by code units: the order of the database depends on its collation.
    .with({ type: P.select(P.union(grantTypes.enum, grantTypes.enumSet)) }, (type) => ({
      options: options.toSorted(),
      type
    }))
    .exhaustive();

export const readCatalogModel = async ({
  tx,
  version
}: {
  tx: TenantTransaction<EngineDB>;
  version: number;
}): Promise<CatalogModel> => {
  const grants = await tx
    .selectFrom("catalog_version_grants")
    .innerJoin("grant_defs", "grant_defs.id", "catalog_version_grants.grant_def_id")
    .innerJoin("grant_def_revisions", "grant_def_revisions.id", "catalog_version_grants.grant_def_revision_id")
    .where("catalog_version_grants.catalog_version", "=", version)
    .select((eb) => [
      "grant_defs.key",
      "grant_def_revisions.grant_type as grantType",
      // A revision fills only the bounds of its own kind of number.
      eb.fn.coalesce("grant_def_revisions.number_integer_max", "grant_def_revisions.number_decimal_max").as("max"),
      eb.fn.coalesce("grant_def_revisions.number_integer_min", "grant_def_revisions.number_decimal_min").as("min"),
      eb
        .fn<string[]>("array", [
          eb
            .selectFrom("grant_def_enum_values")
            .select("grant_def_enum_values.value")
            .whereRef("grant_def_enum_values.grant_def_revision_id", "=", "grant_def_revisions.id")
        ])
        .as("options")
    ])
    .execute();

  return {
    // fromEntries defines own properties, so a grant may be named like a member of Object.prototype.
    grants: Object.fromEntries(grants.map((grant) => [grant.key, toCatalogGrant(grant)])),
    limits: {},
    namespaces: {},
    plans: {}
  };
};
