import type { Transaction } from "kysely";

import { ok } from "@thresholdkit/utilities";

import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";

import { scopeIdOf, scopeWithIdOrNull } from "../structure/scopeId";
import { type OwnerStores, ownerStoreOf } from "./ownerStoreOf";

// Moves the target from `from` to `to`, then every scope inside it that `from` owns, outermost kind first. This is the
// third step of the lock order.
export const moveOwnedScopes = async ({
  from,
  owners,
  scopeKinds,
  target,
  to,
  tx
}: {
  from: Subject;
  owners: OwnerStores;
  scopeKinds: readonly string[];
  target: ScopeRef;
  to: Subject;
  tx: Transaction<unknown>;
}) => {
  const store = ownerStoreOf({ kind: target.kind, owners });
  const moved = await store.transfer({ from, scopeId: scopeIdOf(target), to, tx });

  if (!moved.ok) {
    return moved;
  }

  // Only the instance has no id. Every scope is inside it, so there is nothing to narrow by.
  const within = scopeWithIdOrNull(target);

  // One at a time: a transaction has one connection. The kinds are listed outermost first.
  for (const kind of scopeKinds.slice(scopeKinds.indexOf(target.kind) + 1)) {
    await ownerStoreOf({ kind, owners }).transferAll({ from, to, tx, within });
  }

  return ok();
};
