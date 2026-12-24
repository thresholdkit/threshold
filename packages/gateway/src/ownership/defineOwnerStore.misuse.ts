import type { Transaction } from "kysely";

import { ok } from "@thresholdkit/utilities";

import { type OwnerStore, defineOwnerStore } from "./defineOwnerStore";

// @ts-expect-error transfer is missing
export const withoutTransfer = defineOwnerStore({ ownedBy: async () => [], ownerOf: async () => null });

// @ts-expect-error transferAll is missing
export const withoutTransferAll = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok()
});

export const transferAllFromOneOwner = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok(),
  // @ts-expect-error transferAll is given a list, `previousOwners`, and no single `from`
  transferAll: async ({ from }) => [from]
});

export const instanceWithin = ({ store, tx }: { store: OwnerStore; tx: Transaction<unknown> }) =>
  // @ts-expect-error the instance is inside no scope; `null` says everywhere
  store.transferAll({ previousOwners: ["key:1"], to: "key:2", tx, within: { kind: "instance" } });

export const readerPassedIn = ({ store, tx }: { store: OwnerStore; tx: Transaction<unknown> }) =>
  // @ts-expect-error a finished store hands `transferAll` its own `ownedBy`, so a caller has none to give
  store.transferAll({ ownedBy: store.ownedBy, previousOwners: ["key:1"], to: "key:2", tx, within: null });
