import type { Transaction } from "kysely";

import { match } from "ts-pattern";

import { gatewayTables } from "../database/gatewayTables";
import { isKeySubject, isUserSubject, keyIdFrom, type Subject } from "./subject";

const hasExpiry = async ({ keyId, tx }: { keyId: string; tx: Transaction<unknown> }) => {
  const key = await gatewayTables(tx)
    .selectFrom("keys")
    .select("id")
    .where("id", "=", keyId)
    .where("expires_at", "is not", null)
    .executeTakeFirst();

  return key !== undefined;
};

// Whether the subject is a key with an expiry, past or not. A user has none.
export const isExpiringKey = async ({ subject, tx }: { subject: Subject; tx: Transaction<unknown> }) =>
  match(subject)
    .when(isKeySubject, async (key) => hasExpiry({ keyId: keyIdFrom(key), tx }))
    .when(isUserSubject, async () => false)
    .exhaustive();
