import type { Kysely } from "kysely";

import { ENGINE_SCHEMA, defineEngine } from "@thresholdkit/engine";
import { defineDoor } from "@thresholdkit/gateway";
import { type RuntimePool, createTenantStorage, instanceGate } from "@thresholdkit/postgres";

import { composition } from "./composition";
import { tenancy } from "./tenancy";

// `db` reaches the gateway's tables, and `pool` serves the engine. The caller opens and closes both.
export const defineAppDoor = ({ db, pool }: { db: Kysely<unknown>; pool: RuntimePool }) => {
  const { engine, issue } = defineEngine({
    instanceGate,
    storage: createTenantStorage({ binding: tenancy.binding, pool, schema: ENGINE_SCHEMA })
  });

  return defineDoor({ composition, db, engine, issue });
};
