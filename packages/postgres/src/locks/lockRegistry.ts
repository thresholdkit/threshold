import type { UnionOf } from "@thresholdkit/shared-utilities/types";

import { nook, ok } from "@thresholdkit/shared-utilities/output";

declare const lockKeyBrand: unique symbol;

// Advisory locks of one database share one key space, so every use needs its own class or two uses would block each other.
// Only createLockKey and createPolicyLockKey produce one, so a key is always int4 and in the right class space.
export type LockKey = readonly [classId: number, key: number] & { readonly [lockKeyBrand]: true };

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
  notPolicyClass: "lock_class_not_policy",
  reserved: "lock_class_reserved"
} as const;

export type LockKeyError = UnionOf<typeof lockKeyErrors>;

const INT4_BITS = 32;
const INT4_MIN = -(2 ** (INT4_BITS - 1));
const INT4_MAX = 2 ** (INT4_BITS - 1) - 1;

const isInt4 = (value: number) => Number.isInteger(value) && value >= INT4_MIN && value <= INT4_MAX;

const isPolicyClass = (lockClass: number) => lockClass >= POLICY_FIRST_CLASS && lockClass <= POLICY_LAST_CLASS;

// The one place a plain pair becomes a LockKey.
const buildLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  if (!isInt4(lockClass) || !isInt4(id)) {
    return nook({ code: lockKeyErrors.notInt4 });
  }

  const key = [lockClass, id] as unknown as LockKey;

  return ok({ key });
};

// Postgres takes two int4 lock keys; anything else fails at the server or wraps silently.
// Policy-range classes are refused here so an open use can never collide with a policy.
export const createLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  if (isPolicyClass(lockClass)) {
    return nook({ code: lockKeyErrors.reserved });
  }

  return buildLockKey({ id, lockClass });
};

// For tenancy policies, whose classes come only from POLICY_LOCK_CLASS_RANGE.
export const createPolicyLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  if (!isPolicyClass(lockClass)) {
    return nook({ code: lockKeyErrors.notPolicyClass });
  }

  return buildLockKey({ id, lockClass });
};

// A failure here is a programming error in a constant, so it throws at module init.
const lockKeyOf = ({ id, lockClass }: { id: number; lockClass: number }) => {
  const result = createLockKey({ id, lockClass });

  if (!result.ok) {
    throw new TypeError(`Invalid lock key ${lockClass}/${id}: ${result.code}`);
  }

  return result.key;
};

const OPEN_KEY_ID = 0;

// Fixed keys of the open classes: one process-wide lock per class.
export const openLockKeys = {
  catalog: lockKeyOf({ id: OPEN_KEY_ID, lockClass: lockClasses.catalog }),
  instanceGate: lockKeyOf({ id: OPEN_KEY_ID, lockClass: lockClasses.instanceGate }),
  jobs: lockKeyOf({ id: OPEN_KEY_ID, lockClass: lockClasses.jobs })
} as const;
