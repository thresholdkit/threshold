import type { Transaction } from "kysely";

import { ok, type ReadonlyList } from "@thresholdkit/utilities";

import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";
import type { OwnerStore } from "./defineOwnerStore";

import { scopeIdOf, scopeWithIdOrNull } from "../structure/scopeId";
import { type OwnerStores, ownerStoreOf } from "./ownerStoreOf";

// Moves every scope of `kinds` that any of `previousOwners` owns to `to`, and returns them. Kind by kind, so that owner
// rows are taken outermost first whoever holds them, when `kinds` lists the outermost first.
export const moveScopes = async ({
  previousOwners,
  kinds,
  owners,
  to,
  tx,
  within
}: {
  previousOwners: ReadonlyList<Subject>;
  kinds: ReadonlyList<string>;
  owners: OwnerStores;
  to: Subject;
  tx: Transaction<unknown>;
  within: Parameters<OwnerStore["transferAll"]>[0]["within"];
}) => {
  const moved: Extract<ScopeRef, { id: string }>[] = [];

  // One at a time: a transaction has one connection.
  for (const kind of kinds) {
    const ids = await ownerStoreOf({ kind, owners }).transferAll({ previousOwners, to, tx, within });

    // One at a time: an app can own more scopes than a call can take arguments.
    for (const id of ids) {
      moved.push({ id, kind });
    }
  }

  return moved;
};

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
  scopeKinds: ReadonlyList<string>;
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

  // The kinds are listed outermost first, so those after the target's can be inside it.
  const kinds = scopeKinds.slice(scopeKinds.indexOf(target.kind) + 1);
  await moveScopes({ kinds, owners, previousOwners: [from], to, tx, within });

  return ok();
};
