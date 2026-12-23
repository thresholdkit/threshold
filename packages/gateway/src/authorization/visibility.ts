import type { Kysely } from "kysely";

import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { ScopeRef } from "../structure/defineStructure";

// What a list may show the caller. `bound` and `owned` say which scopes the caller is related to, not what it is allowed to
// do there. A caller bound at the instance without owning it still gets `everything: false`, and an open action at the
// instance admits any valid key, so such an action has to filter.
// `bound` follows the bindings as stored and does not look at who owns a role, so granting a role has to refuse one that
// is owned outside the scope's chain.
export type Visibility =
  | { everything: true }
  | { bound: readonly ScopeRef[]; everything: false; owned: readonly ScopeRef[] };

export const readVisibility = async ({
  caller,
  db,
  owners
}: {
  caller: Caller;
  db: Kysely<unknown>;
  owners: Readonly<Record<string, OwnerReader>>;
}): Promise<Visibility> => {
  if (caller.ownsInstance) {
    return { everything: true };
  }

  const ownedPerKind = await Promise.all(
    Object.entries(owners).map(async ([kind, store]) => {
      const ids = await store.ownedBy({ db, subject: caller.subject });

      return ids.map((id) => ({ id, kind }));
    })
  );

  return { bound: caller.boundRoles.map(({ scope }) => scope), everything: false, owned: ownedPerKind.flat() };
};
