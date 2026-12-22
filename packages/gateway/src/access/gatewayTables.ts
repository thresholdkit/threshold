import type { Kysely } from "kysely";

import type { GatewayDB } from "./gatewayDb";

const GATEWAY_SCHEMA = "gateway";

// Accepts a transaction too, so a store takes part in its caller's transaction.
export const gatewayTables = (db: Kysely<unknown>) => db.$extendTables<GatewayDB>().withSchema(GATEWAY_SCHEMA);
