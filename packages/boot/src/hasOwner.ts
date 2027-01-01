import type { MaintenanceDb } from "@thresholdkit/postgres";

import { readInstanceOwner } from "@thresholdkit/gateway";
import { errorCode } from "@thresholdkit/settings";

const UNDEFINED_TABLE = "42P01";

// A database that was never migrated has no table to ask.
export const hasOwner = async (db: MaintenanceDb) => {
  try {
    const owner = await readInstanceOwner({ db, seedKeyHash: null });

    return owner.hasOwner;
  } catch (error) {
    if (errorCode(error) === UNDEFINED_TABLE) {
      return false;
    }

    throw error;
  }
};
