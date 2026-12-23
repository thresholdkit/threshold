import type { Transaction } from "kysely";

import { type Nullable, ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { defineOwnerStore } from "./defineOwnerStore";

export const accepted = defineOwnerStore({
  ownedBy: async ({ subjects }) => {
    expectTypeOf(subjects).toEqualTypeOf<readonly Subject[]>();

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
  transferAll: async ({ previousOwners, within }) => {
    expectTypeOf(previousOwners).toEqualTypeOf<readonly Subject[]>();
    expectTypeOf(within).toEqualTypeOf<Nullable<{ id: string; kind: string }>>();

    return [];
  }
});
