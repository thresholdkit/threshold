import { defineNamedRows, namedModes } from "@thresholdkit/postgres";

import { GATEWAY_SCHEMA } from "./gatewaySchema";

// The rows of each table that a query names. Every call in a transaction replaces what was named before: a caller
// lookup after a lock on the instance owner's row must not still see that row. So two calls never run at once in one
// transaction. `permissions` and `scope_kinds` have no policy: the server never reads them.
export const gatewayRows = defineNamedRows({
  inTransaction: namedModes.replace,
  names: {
    binding_instance: "flag",
    binding_scopes: "uuid",
    binding_subjects: "varchar",
    granted_roles: "uuid",
    key_hashes: "bytea",
    key_ids: "uuid",
    owner_instance: "flag",
    owner_subjects: "varchar",
    role_ids: "uuid",
    role_owners: "uuid",
    shared_roles: "flag"
  },
  schema: GATEWAY_SCHEMA,
  tables: {
    instance_owner: [{ column: "subject", command: "select", named: "owner_subjects" }, { named: "owner_instance" }],
    keys: [
      { column: "key_hash", named: "key_hashes" },
      { column: "id", named: "key_ids" }
    ],
    permissions: [],
    role_bindings: [
      { column: "subject", command: "select", named: "binding_subjects" },
      { column: "scope_id", named: "binding_scopes" },
      { named: "binding_instance", whereNull: "scope_id" }
    ],
    role_permissions: [{ column: "role_id", named: "granted_roles" }],
    roles: [
      { column: "id", command: "select", named: "role_ids" },
      { column: "owner_scope_id", named: "role_owners" },
      { named: "shared_roles", whereNull: "owner_scope_id" }
    ],
    scope_kinds: []
  }
});
