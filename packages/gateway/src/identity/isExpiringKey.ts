import type { Transaction } from "kysely";

import type { Subject } from "./subject";

import { gatewayTables } from "../database/gatewayTables";
import { KEY_PREFIX } from "./lockKeys";

// Whether the subject is a key with an expiry, past or not. A user has none.
export const isExpiringKey = async ({ subject, tx }: { subject: Subject; tx: Transaction<unknown> }) => {
  if (!subject.startsWith(KEY_PREFIX)) {
    return false;
  }

  const key = await gatewayTables(tx)
    .selectFrom("keys")
    .select("id")
    .where("id", "=", subject.slice(KEY_PREFIX.length))
    .where("expires_at", "is not", null)
    .executeTakeFirst();

  return key !== undefined;
};
