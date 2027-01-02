import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import type { NamedRowPolicy } from "./namedRowPolicy";

import { createNamedRowPolicy } from "./expressions/namedRowPolicy";
import { enableRowLevelSecurity } from "./expressions/rowLevelSecurity";

// For the migration that creates the table, so the table never exists without its policies.
export const protectNamedRows = async ({
  db,
  policies,
  schema,
  table
}: {
  db: Kysely<unknown>;
  policies: ReadonlyList<NamedRowPolicy>;
  schema: string;
  table: string;
}) => {
  await enableRowLevelSecurity({ schema, table }).execute(db);

  for (const policy of policies) {
    await createNamedRowPolicy({ policy, schema, table }).execute(db);
  }
};
