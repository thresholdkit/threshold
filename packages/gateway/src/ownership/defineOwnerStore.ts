import type { FailureOutput, Nullable, SuccessOutput, ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely, Transaction } from "kysely";

import { failureStatuses } from "@thresholdkit/routes";

import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";

import { defineErrors } from "../errors/defineErrors";

export const ownershipErrors = defineErrors({
  ownerChanged: {
    code: "owner_changed",
    status: failureStatuses.conflict,
    summary: "The owner of the scope changed. Read it again and retry."
  },
  ownerInactive: {
    code: "owner_inactive",
    status: failureStatuses.conflict,
    summary: "The new owner must be a live API key."
  },
  ownerKeyExpires: {
    code: "owner_key_expires",
    status: failureStatuses.conflict,
    summary: "The new owner's key has an expiry, and the key of an owner must not expire."
  },
  ownerNotMember: {
    code: "owner_not_member",
    status: failureStatuses.conflict,
    summary: "The new owner is not a member of a scope that it has to belong to."
  },
  ownershipBusy: {
    code: "ownership_busy",
    status: failureStatuses.conflict,
    summary: "Ownership changed while this ran. Try again."
  },
  sameOwner: { code: "same_owner", status: failureStatuses.conflict, summary: "The new owner owns the scope already." }
});

// One store per scope kind, so a scope id is enough. The instance's id is "instance".
// Handles are untyped: a store adds its own tables with $extendTables, and Kysely refuses a typed handle here.
//
// A list of subjects can be longer than a statement can have parameters, 65,535, and whoever can create keys decides
// how long it is. So a store sends it as one array parameter.
export type OwnerReader = {
  // The ids of the scopes that any of `subjects` owns.
  ownedBy: (a: { db: Kysely<unknown>; subjects: ReadonlyList<Subject> }) => Promise<readonly string[]>;
  ownerOf: (a: { db: Kysely<unknown>; scopeId: string }) => Promise<Nullable<Subject>>;
};

export type OwnerStore = OwnerReader & {
  transfer: (a: {
    from: Subject;
    scopeId: string;
    to: Subject;
    tx: Transaction<unknown>;
  }) => Promise<SuccessOutput | FailureOutput<{ code: typeof ownershipErrors.ownerChanged.code }>>;
  // Moves every scope of this kind that any of `previousOwners` owns and returns their ids. With `within`, only the
  // scopes inside that scope move, so a kind whose scopes are never inside it moves nothing. An empty `previousOwners`
  // moves nothing. `to` has been checked by the caller and is never in `previousOwners`.
  transferAll: (a: {
    previousOwners: ReadonlyList<Subject>;
    to: Subject;
    tx: Transaction<unknown>;
    // Never the instance, which has no id: `null` is the only way to say everywhere.
    within: Nullable<Extract<ScopeRef, { id: string }>>;
  }) => Promise<readonly string[]>;
};

type TransferAllArgs = Parameters<OwnerStore["transferAll"]>[0];

// A store as its module writes it. Its `transferAll` is also given the store's `ownedBy`, for a store that has to read
// what `previousOwners` own before it can write.
type OwnerStoreDefinition = Omit<OwnerStore, "transferAll"> & {
  transferAll: (a: TransferAllArgs & Pick<OwnerReader, "ownedBy">) => ReturnType<OwnerStore["transferAll"]>;
};

// Each operation is called on `store` itself, so a store that is a class instance keeps `this`.
export const defineOwnerStore = (store: OwnerStoreDefinition): OwnerStore => {
  const ownedBy: OwnerReader["ownedBy"] = (call) => store.ownedBy(call);

  return {
    ownedBy,
    ownerOf: (call) => store.ownerOf(call),
    transfer: (call) => store.transfer(call),
    // Not the returned store's `ownedBy` property: replacing that, as a spy does, leaves this call as it is.
    transferAll: (call) => store.transferAll({ ...call, ownedBy })
  };
};
