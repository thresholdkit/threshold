import type { LedgerResponse } from "@thresholdkit/migration-protocol";
import type { Nullable } from "@thresholdkit/utilities";

import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

type Tx = TenantTransaction<EngineDB>;

export const readHead = async (tx: Tx): Promise<Nullable<number>> => {
  const { head } = await tx
    .selectFrom("catalog_versions")
    .select(({ fn }) => fn.max<Nullable<number>>("version").as("head"))
    .executeTakeFirstOrThrow();

  return head;
};

export const readLedger = (tx: Tx): Promise<LedgerResponse> =>
  tx
    .selectFrom("catalog_versions")
    .select(["migration_name as name", "checksum", "version as catalogVersion"])
    .orderBy("version")
    .execute();

export const hasVersion = async ({ tx, version }: { tx: Tx; version: number }): Promise<boolean> => {
  const row = await tx
    .selectFrom("catalog_versions")
    .select("version")
    .where("version", "=", version)
    .executeTakeFirst();

  return row !== undefined;
};
