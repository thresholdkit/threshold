import type { MaintenanceDb } from "@thresholdkit/postgres";

import { bootstrapOwner } from "@thresholdkit/gateway";
import { errorCode } from "@thresholdkit/settings";

const UNDEFINED_TABLE = "42P01";

// Without a key to deliver, `bootstrapOwner` writes nothing and succeeds only when there is an owner. A database that
// was never migrated has no table to ask.
export const hasOwner = async (db: MaintenanceDb) => {
  try {
    const answer = await bootstrapOwner({ db, deliver: null, seedKeyHash: null });

    return answer.ok;
  } catch (error) {
    if (errorCode(error) === UNDEFINED_TABLE) {
      return false;
    }

    throw error;
  }
};
