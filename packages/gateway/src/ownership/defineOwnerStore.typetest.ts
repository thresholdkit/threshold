import type { Transaction } from "kysely";

import { type Nullable, ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { defineOwnerStore } from "./defineOwnerStore";

export const accepted = defineOwnerStore({
  ownedBy: async ({ subject }) => {
    expectTypeOf(subject).toEqualTypeOf<Subject>();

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
  transferAll: async ({ within }) => {
    expectTypeOf(within).toEqualTypeOf<Nullable<{ id: string; kind: string }>>();

    return [];
  }
});
