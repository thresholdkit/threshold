import type { Nullable } from "@thresholdkit/utilities";
import type { ExpressionBuilder } from "kysely";

import { jsonBuildObject } from "kysely/helpers/postgres";

import type { ScopeWithId } from "../../structure/scopeId";
import type { GatewayDB } from "../gatewayDb";

// The scope that owns the role of the row, or null for a role without an owner.
export const ownerScope = (eb: ExpressionBuilder<GatewayDB, "roles">) =>
  eb
    .case()
    .when("roles.owner_scope_id", "is not", null)
    .then(jsonBuildObject({ id: eb.ref("roles.owner_scope_id"), kind: eb.ref("roles.owner_scope_kind") }))
    .end()
    // Check constraints guarantee that the id and the kind are both null or both set.
    .$castTo<Nullable<ScopeWithId>>();
