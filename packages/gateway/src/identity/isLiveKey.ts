import type { Expression, ExpressionBuilder } from "kysely";

import type { GatewayDB } from "../database/gatewayDb";

import { clockTimestamp, now } from "../database/expressions/columnTypes";

// Neither revoked nor expired at `time`, on the database's clock.
const isLiveKeyAt = (time: Expression<Date>) => (eb: ExpressionBuilder<GatewayDB, "keys">) =>
  eb.and([eb("revoked_at", "is", null), eb.or([eb("expires_at", "is", null), eb("expires_at", ">", time)])]);

export const isLiveKey = isLiveKeyAt(now);

// For a check made after a lock: the wait may be long, and `now()` stays at the start of the transaction.
export const isStillLiveKey = isLiveKeyAt(clockTimestamp);
