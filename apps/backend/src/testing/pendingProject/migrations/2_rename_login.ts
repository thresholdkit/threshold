import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "../catalog";

export default defineMigration((t: MigrationRunner<Before<"2_rename_login">>) =>
  t
    .step((t) => t.grants.rename("login", "sso"))
    .step((t) => t.grants.create("history-days", { max: 90, type: "number", valueType: "integer" }))
);
