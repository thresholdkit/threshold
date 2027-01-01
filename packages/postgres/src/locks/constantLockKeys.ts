import { createLockKey, lockClasses } from "./lockRegistry";

const INSTANCE_GATE_KEY_ID = 0;
const CATALOG_KEY_ID = 0;
const SERVER_RIGHTS_KEY_ID = 0;

// A failure here is a programming error in a constant, so it throws at module init.
const lockKeyOf = ({ id, lockClass }: { id: number; lockClass: number }) => {
  const result = createLockKey({ id, lockClass });

  if (!result.ok) {
    throw new TypeError(`Invalid lock key ${lockClass}/${id}: ${result.code}`);
  }

  return result.key;
};

// Fixed keys; keys that carry an id of their own (a tenant or job hash) are built with createLockKey.
export const instanceGateLockKey = lockKeyOf({ id: INSTANCE_GATE_KEY_ID, lockClass: lockClasses.instanceGate });

export const catalogLockKey = lockKeyOf({ id: CATALOG_KEY_ID, lockClass: lockClasses.catalog });

export const serverRightsLockKey = lockKeyOf({ id: SERVER_RIGHTS_KEY_ID, lockClass: lockClasses.serverRights });
