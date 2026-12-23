import type { ExpressionBuilder } from "kysely";

import type { GatewayDB } from "../../database/gatewayDb";

import { KEY_PREFIX } from "../../identity/lockKeys";

const ID_START = KEY_PREFIX.length + 1;

// The id of the key that a binding names, or null for a user. A case, so that no user is ever cast to a uuid.
export const keyIdOf = (eb: ExpressionBuilder<GatewayDB, "role_bindings">) => {
  const id = eb.fn<string>("substr", ["role_bindings.subject", eb.lit(ID_START)]);

  return eb.case().when("role_bindings.subject", "like", `${KEY_PREFIX}%`).then(eb.cast<string>(id, "uuid")).end();
};
