import type { Nullable } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { prepared } from "@thresholdkit/postgres";
import { jsonArrayFrom, jsonBuildObject } from "kysely/helpers/postgres";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { ScopeRef } from "../structure/defineStructure";
import type { Subject } from "./subject";

import { ownerScope } from "../database/expressions/ownerScope";
import { gatewayTables } from "../database/gatewayTables";
import { array } from "./expressions/array";
import { jsonStripNulls } from "./expressions/jsonStripNulls";
import { keySubject } from "./expressions/keySubject";
import { isLiveKey } from "./isLiveKey";
import { hashKey, isKey } from "./keyFormat";

export type Caller = {
  // Every binding of the subject, whatever its scope.
  boundRoles: readonly BoundRole[];
  ownsInstance: boolean;
  subject: Subject;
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

  const query = gatewayTables(db)
    .selectFrom((eb) =>
      eb
        .selectFrom("keys")
        .select((eb) => keySubject(eb.ref("id")).as("subject"))
        .where("key_hash", "=", hashKey(key))
        .where(isLiveKey)
        .as("caller")
    )
    .select((eb) => [
      "caller.subject",
      jsonArrayFrom(
        eb
          .selectFrom("role_bindings")
          .innerJoin("roles", "roles.id", "role_bindings.role_id")
          .select((binding) => [
            // A check constraint guarantees that only the instance has no id, so the stripped object is a ScopeRef.
            jsonStripNulls(
              jsonBuildObject({
                id: binding.ref("role_bindings.scope_id"),
                kind: binding.ref("role_bindings.scope_kind")
              })
            )
              .$castTo<ScopeRef>()
              .as("scope"),
            array(
              binding
                .selectFrom("role_permissions")
                .select("role_permissions.permission")
                .whereRef("role_permissions.role_id", "=", "role_bindings.role_id")
            ).as("permissions"),
            ownerScope(binding).as("ownerScope")
          ])
          .whereRef("role_bindings.subject", "=", "caller.subject")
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
    ]);

  // Every request runs this, and only its values vary.
  const row = await prepared(query).executeTakeFirst();

  return row ?? null;
};
