import { componentTenancies, defineComponentDescriptor } from "@thresholdkit/postgres";

import { gatewayRows } from "./gatewayRows";
import { GATEWAY_SCHEMA } from "./gatewaySchema";

export const gatewayTrack = defineComponentDescriptor({
  name: "gateway",
  // A start refuses a database whose tables of this schema differ from these.
  namedRows: gatewayRows.policies,
  // Names are the ledger ids of applied migrations: renaming one makes databases and backups treat it as unapplied.
  provider: {
    getMigrations: async () => ({
      "1797937704080_access-baseline": await import("./migrations/1797937704080_access-baseline"),
      "1798019777379_role-owner-scope": await import("./migrations/1798019777379_role-owner-scope"),
      "1798042318656_role-owner-kind": await import("./migrations/1798042318656_role-owner-kind"),
      "1798121837734_gateway-row-security": await import("./migrations/1798121837734_gateway-row-security")
    })
  },
  schema: GATEWAY_SCHEMA,
  tenancy: componentTenancies.instance
});
