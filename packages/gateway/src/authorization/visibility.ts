import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import type { Caller } from "../identity/callerReader";
import type { OwnerReader } from "../ownership/defineOwnerStore";
import type { ScopeRef } from "../structure/defineStructure";

import { once } from "../shared/once";

// What a list may show the caller. `bound` and `owned` say which scopes the caller is related to, not what it is allowed to
// do there. A caller bound at the instance without owning it still gets `everything: false`, and an open action at the
// instance admits any valid key, so such an action has to filter.
// `bound` follows the bindings as stored and does not look at who owns a role, so granting a role has to refuse one that
// is owned outside the scope's chain.
// `owned` asks the owner stores when it is first called, so a list that needs only `bound` costs no query.
export type Visibility =
  | { everything: true }
  | { bound: ReadonlyList<ScopeRef>; everything: false; owned: () => Promise<readonly ScopeRef[]> };

export const readVisibility = ({
  caller,
  db,
  owners
}: {
  caller: Caller;
  db: Kysely<unknown>;
  owners: Readonly<Record<string, OwnerReader>>;
}): Visibility => {
  if (caller.ownsInstance) {
    return { everything: true };
  }

  return {
    bound: caller.boundRoles.map(({ scope }) => scope),
    everything: false,
    owned: once(async () => {
      const ownedPerKind = await Promise.all(
        Object.entries(owners).map(async ([kind, store]) => {
          const ids = await store.ownedBy({ db, subjects: [caller.subject] });

          return ids.map((id) => ({ id, kind }));
        })
      );

      return ownedPerKind.flat();
    })
  };
};
