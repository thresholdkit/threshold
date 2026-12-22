import type { ComponentDescriptor } from "@thresholdkit/postgres";

export const gatewayTrack = {
  name: "gateway",
  // Names are the ledger ids of applied migrations: renaming one makes databases and backups treat it as unapplied.
  provider: {
    getMigrations: async () => ({
      "1797937704080_access-baseline": await import("./migrations/1797937704080_access-baseline")
    })
  },
  schema: "gateway",
  tenancy: "instance"
} as const satisfies ComponentDescriptor;
