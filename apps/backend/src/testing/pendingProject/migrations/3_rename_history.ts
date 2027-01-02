import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "../catalog";

export default defineMigration((t: MigrationRunner<Before<"3_rename_history">>) =>
  t.step((t) => t.grants.rename("history-days", "retention-days"))
);
