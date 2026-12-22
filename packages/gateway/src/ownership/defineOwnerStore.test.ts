import type { Transaction } from "kysely";

import { ok } from "@thresholdkit/utilities";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { defineOwnerStore } from "./defineOwnerStore";

describe("defineOwnerStore", () => {
  it("gives the store's methods their parameter types without annotations", () => {
    defineOwnerStore({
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
      }
    });
  });

  it("refuses a store without transfer", () => {
    const refused = () => {
      // @ts-expect-error transfer is missing
      defineOwnerStore({ ownedBy: async () => [], ownerOf: async () => null });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("returns the store as it was given", () => {
    const store = { ownedBy: async () => [], ownerOf: async () => null, transfer: async () => ok() };

    expect(defineOwnerStore(store)).toBe(store);
  });
});
