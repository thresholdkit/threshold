import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Transaction } from "kysely";

import type { Subject } from "../identity/subject";

import { type OwnerStores, withInstanceStore } from "./ownerStoreOf";

// Whether any of `subjects` still owns a scope of any kind.
export const ownsAny = async ({
  owners,
  subjects,
  tx
}: {
  owners: OwnerStores;
  subjects: ReadonlyList<Subject>;
  tx: Transaction<unknown>;
}) => {
  // One at a time: a transaction has one connection.
  for (const store of Object.values(withInstanceStore(owners))) {
    const owned = await store.ownedBy({ db: tx, subjects });

    if (owned.length > 0) {
      return true;
    }
  }

  return false;
};
