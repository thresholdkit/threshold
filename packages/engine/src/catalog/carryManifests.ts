import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

// A new version starts with what the one before holds.
export const carryManifests = async ({
  from,
  to,
  tx
}: {
  from: number;
  to: number;
  tx: TenantTransaction<EngineDB>;
}) => {
  await tx
    .insertInto("catalog_version_grants")
    .columns(["catalog_version", "grant_def_id", "grant_def_revision_id", "deprecated"])
    .expression(
      tx
        .selectFrom("catalog_version_grants")
        .select((eb) => [
          eb.val(to).as("catalogVersion"),
          "grant_def_id as grantDefId",
          "grant_def_revision_id as grantDefRevisionId",
          "deprecated"
        ])
        .where("catalog_version", "=", from)
    )
    .execute();
};
