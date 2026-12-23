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

export const instanceWithin = ({ store, tx }: { store: OwnerStore; tx: Transaction<unknown> }) =>
  // @ts-expect-error the instance is inside no scope; `null` says everywhere
  store.transferAll({ from: "key:1", to: "key:2", tx, within: { kind: "instance" } });
