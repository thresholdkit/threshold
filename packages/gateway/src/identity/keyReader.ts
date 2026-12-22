import type { Nullable } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import type { Subject } from "./subject";

import { now } from "../database/expressions/columnTypes";
import { gatewayTables } from "../database/gatewayTables";

// The database clock decides expiry, so replicas with drifting clocks agree.
export const findActiveKey = async ({
  db,
  keyHash
}: {
  db: Kysely<unknown>;
  keyHash: Buffer;
}): Promise<Nullable<Subject>> => {
  const row = await gatewayTables(db)
    .selectFrom("keys")
    .select((eb) => eb(eb.val("key:"), "||", eb.cast<string>("id", "text")).$castTo<Subject>().as("subject"))
    .where("key_hash", "=", keyHash)
    .where("revoked_at", "is", null)
    .where((eb) => eb.or([eb("expires_at", "is", null), eb("expires_at", ">", now)]))
    .executeTakeFirst();

  return row?.subject ?? null;
};
