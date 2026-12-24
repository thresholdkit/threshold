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
//
// A list of subjects can be longer than a statement can have parameters, 65,535, and whoever can create keys decides
// how long it is. So a store sends it as one array parameter.
export type OwnerReader = {
  // The ids of the scopes that any of `subjects` owns.
  ownedBy: (a: { db: Kysely<unknown>; subjects: readonly Subject[] }) => Promise<readonly string[]>;
  ownerOf: (a: { db: Kysely<unknown>; scopeId: string }) => Promise<Nullable<Subject>>;
};

export type OwnerStore = OwnerReader & {
  transfer: (a: {
    from: Subject;
    scopeId: string;
    to: Subject;
    tx: Transaction<unknown>;
  }) => Promise<SuccessOutput | FailureOutput<{ code: typeof ownershipErrorCodes.ownerChanged }>>;
  // Moves every scope of this kind that any of `previousOwners` owns and returns their ids. With `within`, only the
  // scopes inside that scope move, so a kind whose scopes are never inside it moves nothing. An empty `previousOwners`
  // moves nothing. `to` has been checked by the caller and is never in `previousOwners`.
  transferAll: (a: {
    previousOwners: readonly Subject[];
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
