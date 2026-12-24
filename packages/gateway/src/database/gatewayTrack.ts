import { componentTenancies, defineComponentDescriptor } from "@thresholdkit/postgres";

import { GATEWAY_SCHEMA } from "./gatewaySchema";

export const gatewayTrack = defineComponentDescriptor({
  name: "gateway",
  // Names are the ledger ids of applied migrations: renaming one makes databases and backups treat it as unapplied.
  provider: {
    getMigrations: async () => ({
      "1797937704080_access-baseline": await import("./migrations/1797937704080_access-baseline"),
      "1798019777379_role-owner-scope": await import("./migrations/1798019777379_role-owner-scope"),
      "1798042318656_role-owner-kind": await import("./migrations/1798042318656_role-owner-kind")
    })
  },
  schema: GATEWAY_SCHEMA,
  tenancy: componentTenancies.instance
});
