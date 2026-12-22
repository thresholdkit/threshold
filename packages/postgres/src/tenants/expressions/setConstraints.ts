import type { ConstraintMode } from "@thresholdkit/engine";

import { type QueryExecutorProvider, sql } from "kysely";

// Kysely has no SET CONSTRAINTS builder. The mode is one of two constants, never caller text.
export const setConstraints = async ({ mode, tx }: { mode: ConstraintMode; tx: QueryExecutorProvider }) => {
  await sql`set constraints all ${sql.raw(mode)}`.execute(tx);
};
