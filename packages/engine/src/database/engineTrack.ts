import type { MigrationProvider } from "kysely/migration";

import { ENGINE_SCHEMA } from "./engineSchema";

// Structural: the engine cannot import ComponentDescriptor from the postgres package.
export const engineTrack = {
  name: "engine",
  // Names are the ledger ids of applied migrations: renaming one makes databases and backups treat it as unapplied.
  provider: {
    getMigrations: async () => ({
      "1797592888160_definitions-and-revisions": await import("./migrations/1797592888160_definitions-and-revisions"),
      "1797592889503_catalog-manifests": await import("./migrations/1797592889503_catalog-manifests"),
      "1797592890874_contexts": await import("./migrations/1797592890874_contexts"),
      "1797592892222_configuration": await import("./migrations/1797592892222_configuration"),
      "1797698835127_plan-grants": await import("./migrations/1797698835127_plan-grants")
    })
  } satisfies MigrationProvider,
  schema: ENGINE_SCHEMA,
  tenancy: "scoped"
} as const;
