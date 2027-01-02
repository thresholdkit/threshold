import type { Kysely, Transaction } from "kysely";

import { ok, type ReadonlyList } from "@thresholdkit/utilities";

import type { Subject } from "../identity/subject";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { INSTANCE_KIND, type ScopeRef } from "../structure/defineStructure";
import { scopeIdOf, scopeKeyOf } from "../structure/scopeId";
import { lockInstance } from "./lockInstance";
import { type OwnerStores, ownerStoreOf } from "./ownerStoreOf";

// By code units: an order that follows a locale could differ between two servers that share one database.
const compareIds = ({ first, second }: { first: string; second: string }) =>
  first < second ? -1 : Number(first > second);

// The order in which the owner rows of several scopes are locked: outermost kind first, then by id, so that two writes
// naming the same scopes cannot wait for each other. A scope named twice is kept once, and the instance, whose row has
// its own place in the lock order, not at all.
export const inLockOrder = ({
  scopeKinds,
  scopes
}: {
  scopeKinds: ReadonlyList<string>;
  scopes: ReadonlyList<ScopeRef>;
}) => {
  const distinct = new Map(scopes.map((scope) => [scopeKeyOf(scope), scope]));

  return [...distinct.values()]
    .filter(({ kind }) => kind !== INSTANCE_KIND)
    .toSorted(
      (first, second) =>
        scopeKinds.indexOf(first.kind) - scopeKinds.indexOf(second.kind) ||
        compareIds({ first: scopeIdOf(first), second: scopeIdOf(second) })
    );
};

export type OwnerRow = { owner: Subject; scope: ScopeRef };

// Bound at the instance or owning it. A write that makes such a subject an owner takes the instance lock.
export const isInstanceLevel = async ({ db, subject }: { db: Kysely<unknown>; subject: Subject }) => {
  const { instanceLevel } = await gatewayRows.readNamedOrThrow({
    db,
    named: { binding_subjects: [subject], owner_subjects: [subject] },
    query: (named) =>
      gatewayTables(named).selectNoFrom((eb) =>
        eb
          .or([
            eb.exists(
              eb
                .selectFrom("role_bindings")
                .select("id")
                .where("subject", "=", subject)
                .where("scope_kind", "=", INSTANCE_KIND)
            ),
            eb.exists(eb.selectFrom("instance_owner").select("subject").where("subject", "=", subject))
          ])
          // Postgres answers with a boolean; Kysely also allows for dialects that answer with a number.
          .$castTo<boolean>()
          .as("instanceLevel")
      )
  });

  return instanceLevel;
};

// Who owns each of `scopes`, in their order. A scope without an owner has no row to lock.
export const readOwnerRows = async ({
  db,
  owners,
  scopes
}: {
  db: Kysely<unknown>;
  owners: OwnerStores;
  scopes: ReadonlyList<ScopeRef>;
}) => {
  const rows: OwnerRow[] = [];

  // One at a time: `db` may be a transaction, which has one connection.
  for (const scope of scopes) {
    const owner = await ownerStoreOf({ kind: scope.kind, owners }).ownerOf({ db, scopeId: scopeIdOf(scope) });

    if (owner !== null) {
      rows.push({ owner, scope });
    }
  }

  return rows;
};

// The first two steps of the lock order: the instance, then the owner rows of containing scopes, outermost first. A
// transfer to the same owner locks a row, and answers that the owner changed since it was read.
export const lockOwnerRows = async ({
  instance,
  owners,
  rows,
  tx
}: {
  instance: boolean;
  owners: OwnerStores;
  rows: ReadonlyList<OwnerRow>;
  tx: Transaction<unknown>;
}) => {
  if (instance) {
    await lockInstance({ tx });
  }

  for (const { owner, scope } of rows) {
    const store = ownerStoreOf({ kind: scope.kind, owners });
    const locked = await store.transfer({ from: owner, scopeId: scopeIdOf(scope), to: owner, tx });

    if (!locked.ok) {
      return locked;
    }
  }

  return ok();
};
