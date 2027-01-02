import type { Transaction } from "kysely";

import { type FailureOutput, type SuccessOutput, nook, ok, unique, type ReadonlyList } from "@thresholdkit/utilities";

import type { ScopeChain, ScopeRef } from "../structure/defineStructure";

import { ruleErrors } from "../authorization/rules";
import { type CodeOf, defineErrors } from "../errors/defineErrors";
import { isExpiringKey } from "../identity/isExpiringKey";
import { lockKeys } from "../identity/lockKeys";
import { isKeySubject, type Subject } from "../identity/subject";
import { ownershipErrors } from "../ownership/defineOwnerStore";
import { inLockOrder, isInstanceLevel, lockOwnerRows, readOwnerRows } from "../ownership/lockOwnerRows";
import { type OwnerStores, ownerStoreOf } from "../ownership/ownerStoreOf";
import { isSameScope, scopeIdOf } from "../structure/scopeId";
import { hasBindingAt } from "./bindingStore";

// What `checkNewOwner` can answer. An action that calls it lists them among its errors.
export const newOwnerErrors = defineErrors({
  forbidden: ruleErrors.forbidden,
  ownerChanged: ownershipErrors.ownerChanged,
  ownerInactive: ownershipErrors.ownerInactive,
  ownerKeyExpires: ownershipErrors.ownerKeyExpires,
  ownerNotMember: ownershipErrors.ownerNotMember,
  ownershipBusy: ownershipErrors.ownershipBusy
});

export type NewOwnerErrorCode = CodeOf<typeof newOwnerErrors>;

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
  scopes: ReadonlyList<ScopeRef>;
  tx: Transaction<unknown>;
}) => {
  for (const scope of unique(scopes)) {
    const current = await ownerStoreOf({ kind: scope.kind, owners }).ownerOf({ db: tx, scopeId: scopeIdOf(scope) });
    const member = current === owner || (await hasBindingAt({ db: tx, scope, subject: owner }));

    if (!member) {
      return nook({ code: ownershipErrors.ownerNotMember.code });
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
    return nook({ code: ruleErrors.forbidden.code });
  }

  // Temporary: nobody can prove to be a user yet, so a scope that a user owned would have no one to act for it. This
  // goes when sign-in exists, and the user's own row is then locked and checked here instead. Only a user who is a
  // member gets this far: `checkMembership` answers `owner_not_member` for any other. It comes before the answers that
  // follow, which would say more about a user.
  if (!isKeySubject(owner) || !live.has(owner)) {
    return nook({ code: ownershipErrors.ownerInactive.code });
  }

  if (await isExpiringKey({ subject: owner, tx })) {
    return nook({ code: ownershipErrors.ownerKeyExpires.code });
  }

  return (await isInstanceLevel({ db: tx, subject: owner })) === wasInstanceLevel
    ? ok()
    : nook({ code: ownershipErrors.ownershipBusy.code });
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
  memberOf: ReadonlyList<ScopeRef>;
  owner: Subject;
  owners: OwnerStores;
  principal: Subject;
  scopeKinds: ReadonlyList<string>;
  // Whether the action's policy still lets the caller run it, when it owns `ownedScopes` of the chain and, if
  // `countsInstance`, whatever else the caller holds as the instance owner.
  stillAllowed: (a: { countsInstance: boolean; ownedScopes: ReadonlyList<ScopeRef> }) => Promise<boolean>;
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
    return nook({ code: ruleErrors.forbidden.code });
  }

  const member = await checkMembership({ owner, owners, scopes: memberOf, tx });

  return member.ok ? checkOwnerKeys({ owner, principal, tx, wasInstanceLevel }) : member;
};
