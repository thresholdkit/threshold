import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { prepared } from "@thresholdkit/postgres";
import { jsonArrayFrom, jsonBuildObject } from "kysely/helpers/postgres";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { ScopeRef } from "../structure/defineStructure";
import type { Subject } from "./subject";

import { ownerScope } from "../database/expressions/ownerScope";
import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { array } from "./expressions/array";
import { jsonStripNulls } from "./expressions/jsonStripNulls";
import { keySubject } from "./expressions/keySubject";
import { isLiveKey } from "./isLiveKey";
import { hashKey, isKey } from "./keyFormat";

export type Caller = {
  // Every binding of the subject, whatever its scope.
  boundRoles: ReadonlyList<BoundRole>;
  ownsInstance: boolean;
  subject: Subject;
};

// The lookup names the key by its hash, then the caller that it finds, then the roles of that caller's bindings, all in
// one statement.
const callerOf = ({ db, keyHash }: { db: Kysely<unknown>; keyHash: Buffer }) => {
  // The parts of the statement carry no plugins: those of `db` see the statement as a whole, once. In a transaction
  // `db` runs the statement itself, so it keeps them.
  const parts = db.isTransaction ? db : db.withoutPlugins();
  const tables = gatewayTables(parts);

  return gatewayRows.nameFound({
    as: "caller",
    db: parts,
    found: tables
      .selectFrom("keys")
      .select((eb) => keySubject(eb.ref("id")).as("subject"))
      .where("key_hash", "=", keyHash)
      .where(isLiveKey),
    named: { binding_subjects: "subject", owner_subjects: "subject" },
    read: (caller) =>
      gatewayRows.nameFound({
        as: "bound",
        db: parts,
        found: tables
          .selectFrom("role_bindings")
          .innerJoin(caller.as("caller"), "caller.subject", "role_bindings.subject")
          .select([
            "role_bindings.role_id as roleId",
            "role_bindings.scope_id as scopeId",
            "role_bindings.scope_kind as scopeKind"
          ]),
        named: { granted_roles: "roleId", role_ids: "roleId" },
        read: (bound) =>
          tables.selectFrom(caller.as("caller")).select((eb) => [
            "caller.subject",
            jsonArrayFrom(
              eb
                .selectFrom(bound.as("bound"))
                .innerJoin("roles", "roles.id", "bound.roleId")
                .select((binding) => [
                  // A check constraint guarantees that only the instance has no id, so the stripped object is a
                  // ScopeRef.
                  jsonStripNulls(
                    jsonBuildObject({ id: binding.ref("bound.scopeId"), kind: binding.ref("bound.scopeKind") })
                  )
                    .$castTo<ScopeRef>()
                    .as("scope"),
                  array(
                    binding
                      .selectFrom("role_permissions")
                      .select("role_permissions.permission")
                      .whereRef("role_permissions.role_id", "=", "bound.roleId")
                  ).as("permissions"),
                  ownerScope(binding).as("ownerScope")
                ])
            ).as("boundRoles"),
            eb
              .exists(
                eb
                  .selectFrom("instance_owner")
                  .select("instance_owner.subject")
                  .whereRef("instance_owner.subject", "=", "caller.subject")
              )
              // Postgres's exists is a boolean; Kysely also allows for dialects that answer with a number.
              .$castTo<boolean>()
              .as("ownsInstance")
          ])
      })
  });
};

// Reads bindings and instance ownership here, not through separate ports, so a request pays one round trip to learn who
// is calling. The database clock decides expiry, so replicas with drifting clocks agree.
export const findCaller = async ({
  db,
  key
}: {
  db: Kysely<unknown>;
  key: Nullable<string>;
}): Promise<Nullable<Caller>> => {
  if (key === null || !isKey(key)) {
    return null;
  }

  const keyHash = hashKey(key);
  const [row] = await gatewayRows.readNamed({
    db,
    named: { key_hashes: [keyHash] },
    // Every request runs this, and only its values vary.
    query: (named) => prepared(callerOf({ db: named, keyHash }))
  });

  return row ?? null;
};
