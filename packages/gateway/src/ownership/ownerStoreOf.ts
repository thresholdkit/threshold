import type { OwnerReader, OwnerStore } from "./defineOwnerStore";

import { INSTANCE_KIND } from "../structure/defineStructure";
import { instanceOwnerStore } from "./instanceOwnerStore";

// The modules' stores, one per scope kind. The instance's is the gateway's own.
export type OwnerStores = Readonly<Record<string, OwnerStore>>;

// The instance has its own store, which no module declares.
export const withInstanceStore = <Store extends OwnerReader>(
  owners: Readonly<Record<string, Store>>
): Readonly<Record<string, OwnerStore | Store>> => ({
  [INSTANCE_KIND]: instanceOwnerStore,
  ...owners
});

export const ownerStoreOf = ({ kind, owners }: { kind: string; owners: OwnerStores }) => {
  const store = withInstanceStore(owners)[kind];

  if (store === undefined) {
    throw new Error(`No owner store for scope kind "${kind}".`);
  }

  return store;
};
