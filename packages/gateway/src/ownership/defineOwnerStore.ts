import type { FailureOutput, Nullable, SuccessOutput } from "@thresholdkit/utilities";
import type { Kysely, Transaction } from "kysely";

import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";

export const ownershipErrorCodes = {
  ownerChanged: "owner_changed",
  ownerInactive: "owner_inactive",
  ownerKeyExpires: "owner_key_expires",
  ownerNotMember: "owner_not_member",
  ownershipBusy: "ownership_busy",
  sameOwner: "same_owner"
} as const;

// One store per scope kind, so a scope id is enough. The instance's id is "instance".
// Handles are untyped: a store adds its own tables with $extendTables, and Kysely refuses a typed handle here.
export type OwnerReader = {
  ownedBy: (a: { db: Kysely<unknown>; subject: Subject }) => Promise<readonly string[]>;
  ownerOf: (a: { db: Kysely<unknown>; scopeId: string }) => Promise<Nullable<Subject>>;
};

export type OwnerStore = OwnerReader & {
  transfer: (a: {
    from: Subject;
    scopeId: string;
    to: Subject;
    tx: Transaction<unknown>;
  }) => Promise<SuccessOutput | FailureOutput<{ code: typeof ownershipErrorCodes.ownerChanged }>>;
  // Moves every scope of this kind that `from` owns and returns their ids. With `within`, only the scopes inside that
  // scope move, so a kind whose scopes are never inside it moves nothing. `to` has been checked by the caller.
  transferAll: (a: {
    from: Subject;
    to: Subject;
    tx: Transaction<unknown>;
    // Never the instance, which has no id: `null` is the only way to say everywhere.
    within: Nullable<Extract<ScopeRef, { id: string }>>;
  }) => Promise<readonly string[]>;
};

export const defineOwnerStore = (store: OwnerStore): OwnerStore => store;
