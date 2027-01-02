import type { Transaction } from "kysely";

import { type Nullable, ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { type OwnerReader, type OwnerStore, defineOwnerStore } from "./defineOwnerStore";

export const accepted = defineOwnerStore({
  ownedBy: async ({ subjects }) => {
    expectTypeOf(subjects).toEqualTypeOf<ReadonlyArray<Subject>>();

    return [];
  },
  ownerOf: async ({ scopeId }) => {
    expectTypeOf(scopeId).toEqualTypeOf<string>();

    return null;
  },
  transfer: async ({ scopeId, tx }) => {
    expectTypeOf(scopeId).toEqualTypeOf<string>();
    expectTypeOf(tx).toEqualTypeOf<Transaction<unknown>>();

    return ok();
  },
  transferAll: async ({ ownedBy, previousOwners, tx, within }) => {
    expectTypeOf(ownedBy).toEqualTypeOf<OwnerReader["ownedBy"]>();
    expectTypeOf(previousOwners).toEqualTypeOf<ReadonlyArray<Subject>>();
    expectTypeOf(within).toEqualTypeOf<Nullable<{ id: string; kind: string }>>();

    return ownedBy({ db: tx, subjects: previousOwners });
  }
});

// A finished store is called without `ownedBy`, and is an `OwnerStore` like a hand-written one.
expectTypeOf(accepted).toEqualTypeOf<OwnerStore>();
export const transferredAll = ({ tx }: { tx: Transaction<unknown> }) =>
  accepted.transferAll({ previousOwners: ["key:1"], to: "key:2", tx, within: null });

export const redefined = ({ store }: { store: OwnerStore }) => defineOwnerStore(store);
