import type { UnionOf } from "@thresholdkit/shared-utilities/types";

import { nook, ok } from "@thresholdkit/shared-utilities/output";

// Advisory locks of one database share one key space, so every use needs its own class or two uses would block each other.
export type LockKey = readonly [classId: number, key: number];

// Class numbers are frozen once released: replicas of two versions share the key space during a rolling deploy.
export const lockClasses = {
  catalog: 2,
  instanceGate: 1,
  jobs: 3
} as const;

const POLICY_FIRST_CLASS = 100;
const POLICY_LAST_CLASS = 199;

// Reserved for tenancy policies; no open class may fall inside it.
export const POLICY_LOCK_CLASS_RANGE = [POLICY_FIRST_CLASS, POLICY_LAST_CLASS] as const;

export const lockKeyErrors = {
  notInt4: "lock_key_not_int4",
  notPolicyClass: "lock_class_not_policy"
} as const;

export type LockKeyError = UnionOf<typeof lockKeyErrors>;

const INT4_BITS = 32;
const INT4_MIN = -(2 ** (INT4_BITS - 1));
const INT4_MAX = 2 ** (INT4_BITS - 1) - 1;

const isInt4 = (value: number) => Number.isInteger(value) && value >= INT4_MIN && value <= INT4_MAX;

// Postgres takes two int4 lock keys; anything else fails at the server or wraps silently.
export const createLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  if (!isInt4(lockClass) || !isInt4(id)) {
    return nook({ code: lockKeyErrors.notInt4 });
  }

  const key: LockKey = [lockClass, id];

  return ok({ key });
};

// For tenancy policies, whose classes come only from POLICY_LOCK_CLASS_RANGE.
export const createPolicyLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  if (lockClass < POLICY_FIRST_CLASS || lockClass > POLICY_LAST_CLASS) {
    return nook({ code: lockKeyErrors.notPolicyClass });
  }

  return createLockKey({ id, lockClass });
};
