import { jsonBuildObject } from "kysely/helpers/postgres";

import type { BindingReader } from "../authorization/authorizer";

import { array } from "../expressions/array";
import { jsonStripNulls } from "../expressions/jsonStripNulls";
import { type ScopeRef } from "../structure/structure";
import { gatewayTables } from "./gatewayTables";

export const bindingReader: BindingReader = {
  boundRolesOf: async ({ db, subject }) =>
    gatewayTables(db)
      .selectFrom("role_bindings")
      .select((eb) => [
        // A check constraint guarantees that only the instance has no id, so the stripped object is a ScopeRef.
        jsonStripNulls(jsonBuildObject({ id: eb.ref("scope_id"), kind: eb.ref("scope_kind") }))
          .$castTo<ScopeRef>()
          .as("scope"),
        array(
          eb
            .selectFrom("role_permissions")
            .select("role_permissions.permission")
            .whereRef("role_permissions.role_id", "=", "role_bindings.role_id")
        ).as("permissions")
      ])
      .where("subject", "=", subject)
      .execute()
};
