import type { Kysely } from "kysely";

import type { GatewayDB } from "./gatewayDb";

import { GATEWAY_SCHEMA } from "./gatewaySchema";

// Accepts a transaction too, so a store takes part in its caller's transaction.
export const gatewayTables = (db: Kysely<unknown>) => db.$extendTables<GatewayDB>().withSchema(GATEWAY_SCHEMA);
