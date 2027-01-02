import { type NamedRowPolicy, protectNamedRows } from "@thresholdkit/postgres";
import { type Kysely, sql } from "kysely";

import { GATEWAY_SCHEMA } from "../gatewaySchema";

// Row level security on every table: the server's login sees only the rows that a query names. The owner of the tables
// is not held to it, so it is never forced. A server that runs while this migrates can deadlock with it; a cancelled run
// changes nothing and can be repeated.
const policiesByTable = {
  instance_owner: [
    { column: "subject", command: "select", named: "owner_subjects", type: "varchar", writesAlsoMatch: [] },
    { command: "all", named: "owner_instance", type: "flag", whereNull: null, writesAlsoMatch: [] }
  ],
  keys: [
    { column: "key_hash", command: "all", named: "key_hashes", type: "bytea", writesAlsoMatch: [] },
    { column: "id", command: "all", named: "key_ids", type: "uuid", writesAlsoMatch: [] }
  ],
  // No policy, here and on `scope_kinds`: the server's login never sees a row.
  permissions: [],
  role_bindings: [
    { column: "subject", command: "select", named: "binding_subjects", type: "varchar", writesAlsoMatch: [] },
    { column: "scope_id", command: "all", named: "binding_scopes", type: "uuid", writesAlsoMatch: [] },
    { command: "all", named: "binding_instance", type: "flag", whereNull: "scope_id", writesAlsoMatch: [] }
  ],
  role_permissions: [{ column: "role_id", command: "all", named: "granted_roles", type: "uuid", writesAlsoMatch: [] }],
  roles: [
    { column: "id", command: "select", named: "role_ids", type: "uuid", writesAlsoMatch: [] },
    { column: "owner_scope_id", command: "all", named: "role_owners", type: "uuid", writesAlsoMatch: [] },
    { command: "all", named: "shared_roles", type: "flag", whereNull: "owner_scope_id", writesAlsoMatch: [] }
  ],
  scope_kinds: []
} satisfies Record<string, ReadonlyArray<NamedRowPolicy>>;

export const up = async (db: Kysely<unknown>) => {
  for (const [table, policies] of Object.entries(policiesByTable)) {
    await protectNamedRows({ db, policies, schema: GATEWAY_SCHEMA, table });
  }
};

// Kysely 0.29 has no builder for policies or for row level security.
export const down = async (db: Kysely<unknown>) => {
  for (const [table, policies] of Object.entries(policiesByTable)) {
    const target = sql.id(GATEWAY_SCHEMA, table);

    for (const { named } of policies) {
      await sql`drop policy if exists ${sql.id(`named_${named}`)} on ${target}`.execute(db);
    }

    await sql`alter table ${target} disable row level security`.execute(db);
  }
};
