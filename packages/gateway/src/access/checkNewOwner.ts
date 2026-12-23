import type { Transaction } from "kysely";

import { type FailureOutput, type SuccessOutput, type UnionOf, nook, ok, unique } from "@thresholdkit/utilities";

import type { Subject } from "../identity/subject";
import type { ScopeChain, ScopeRef } from "../structure/defineStructure";

import { isExpiringKey } from "../identity/isExpiringKey";
import { KEY_PREFIX, lockKeys } from "../identity/lockKeys";
import { ownershipErrorCodes } from "../ownership/defineOwnerStore";
import { inLockOrder, isInstanceLevel, lockOwnerRows, readOwnerRows } from "../ownership/lockOwnerRows";
import { type OwnerStores, ownerStoreOf } from "../ownership/ownerStoreOf";
import { isSameScope, scopeIdOf } from "../structure/scopeId";
import { accessErrorCodes } from "./accessErrorCodes";
import { hasBindingAt } from "./bindingStore";

export type NewOwnerErrorCode =
  | typeof accessErrorCodes.forbidden
  | Exclude<UnionOf<typeof ownershipErrorCodes>, typeof ownershipErrorCodes.sameOwner>;

// A new owner holds a role at every one of `scopes`, or owns it. Read before an owner changes: afterwards the new owner
// would count as a member of what it was just given.
export const checkMembership = async ({
  owner,
  owners,
  scopes,
  tx
}: {
  owner: Subject;
  owners: OwnerStores;
  scopes: readonly ScopeRef[];
  tx: Transaction<unknown>;
}) => {
  for (const scope of unique(scopes)) {
    const current = await ownerStoreOf({ kind: scope.kind, owners }).ownerOf({ db: tx, scopeId: scopeIdOf(scope) });
    const member = current === owner || (await hasBindingAt({ db: tx, scope, subject: owner }));

    if (!member) {
      return nook({ code: ownershipErrorCodes.ownerNotMember });
    }
  }

  return ok();
};

// The last step of the lock order: the caller's and the new owner's keys. A key that becomes an owner is live and does
// not expire, or the scope could be left without anyone who can act for it. No owner row is waited for after this.
export const checkOwnerKeys = async ({
  owner,
  principal,
  tx,
  wasInstanceLevel
}: {
  owner: Subject;
  principal: Subject;
  tx: Transaction<unknown>;
  // What `isInstanceLevel` said before the locks, which decided whether the instance was locked.
  wasInstanceLevel: boolean;
}): Promise<SuccessOutput | FailureOutput<{ code: NewOwnerErrorCode }>> => {
  const live = await lockKeys({ subjects: [principal, owner], tx });

  if (!live.has(principal)) {
    return nook({ code: accessErrorCodes.forbidden });
  }

  // Temporary: nobody can prove to be a user yet, so a scope that a user owned would have no one to act for it. This
  // goes when sign-in exists, and the user's own row is then locked and checked here instead. Only a user who is a
  // member gets this far: `checkMembership` answers `owner_not_member` for any other. It comes before the answers that
  // follow, which would say more about a user.
  if (!owner.startsWith(KEY_PREFIX) || !live.has(owner)) {
    return nook({ code: ownershipErrorCodes.ownerInactive });
  }

  if (await isExpiringKey({ subject: owner, tx })) {
    return nook({ code: ownershipErrorCodes.ownerKeyExpires });
  }

  return (await isInstanceLevel({ db: tx, subject: owner })) === wasInstanceLevel
    ? ok()
    : nook({ code: ownershipErrorCodes.ownershipBusy });
};

// For an action that creates a scope: every lock and check for its first owner, before the inserts. `chain` is the
// action's, whose target is the new scope's parent: the owner rows of all of them are locked, so that a transfer of any
// runs before or after the insert, never beside it. `memberOf` names scopes that exist already.
export const checkNewOwner = async ({
  chain,
  memberOf,
  owner,
  owners,
  principal,
  scopeKinds,
  stillAllowed,
  tx
}: {
  chain: ScopeChain;
  memberOf: readonly ScopeRef[];
  owner: Subject;
  owners: OwnerStores;
  principal: Subject;
  scopeKinds: readonly string[];
  // Whether the action's policy still lets the caller run it, when it owns `ownedScopes` of the chain and, if
  // `countsInstance`, whatever else the caller holds as the instance owner.
  stillAllowed: (a: { countsInstance: boolean; ownedScopes: readonly ScopeRef[] }) => Promise<boolean>;
  tx: Transaction<unknown>;
}): Promise<SuccessOutput | FailureOutput<{ code: NewOwnerErrorCode }>> => {
  const wasInstanceLevel = await isInstanceLevel({ db: tx, subject: owner });
  const scopes = inLockOrder({ scopeKinds, scopes: [...chain, ...memberOf] });
  const rows = await readOwnerRows({ db: tx, owners, scopes });
  const locked = await lockOwnerRows({ instance: wasInstanceLevel, owners, rows, tx });

  if (!locked.ok) {
    return locked;
  }

  // The gate asked before the locks. A caller that has since handed on what let it in would own a new scope that no
  // transfer moved. Ownership of a scope counts only from the locked rows. For a scope of the caller's own, the instance
  // counts only when it is locked: otherwise it could be handed on again before the commit.
  const ownedScopes = rows.flatMap((row) =>
    row.owner === principal && chain.some((scope) => isSameScope(scope, row.scope)) ? [row.scope] : []
  );
  const allowed = await stillAllowed({ countsInstance: wasInstanceLevel || owner !== principal, ownedScopes });

  if (!allowed) {
    return nook({ code: accessErrorCodes.forbidden });
  }

  const member = await checkMembership({ owner, owners, scopes: memberOf, tx });

  return member.ok ? checkOwnerKeys({ owner, principal, tx, wasInstanceLevel }) : member;
};
