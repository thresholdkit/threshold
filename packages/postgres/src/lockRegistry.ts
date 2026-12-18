import type { UnionOf } from "@thresholdkit/utilities/types";

import { nook, ok } from "@thresholdkit/utilities/output";
import { z } from "zod";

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

const int4 = z.int32();
const policyClass = z.number().min(POLICY_FIRST_CLASS).max(POLICY_LAST_CLASS);

// Postgres takes two int4 lock keys; anything else fails at the server or wraps silently.
const openLockKey = z
  .tuple([z.union([int4.max(POLICY_FIRST_CLASS - 1), int4.min(POLICY_LAST_CLASS + 1)]), int4])
  .readonly()
  .brand<"LockKey">();

const policyLockKey = z
  .tuple([int4.min(POLICY_FIRST_CLASS).max(POLICY_LAST_CLASS), int4])
  .readonly()
  .brand<"LockKey">();

// Advisory locks of one database share one key space, so every use needs its own class or two uses would block each other.
// Only createLockKey and createPolicyLockKey produce one, so a key is always int4 and in the right class space.
export type LockKey = z.infer<typeof openLockKey>;

export const createLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  const parsed = openLockKey.safeParse([lockClass, id]);

  if (parsed.success) {
    return ok({ key: parsed.data });
  }

  return nook({ code: policyClass.safeParse(lockClass).success ? lockKeyErrors.reserved : lockKeyErrors.notInt4 });
};

export const createPolicyLockKey = ({ id, lockClass }: { id: number; lockClass: number }) => {
  const parsed = policyLockKey.safeParse([lockClass, id]);

  if (parsed.success) {
    return ok({ key: parsed.data });
  }

  return nook({
    code: policyClass.safeParse(lockClass).success ? lockKeyErrors.notInt4 : lockKeyErrors.notPolicyClass
  });
};

// A failure here is a programming error in a constant, so it throws at module init.
const lockKeyOf = ({ id, lockClass }: { id: number; lockClass: number }) => {
  const result = createLockKey({ id, lockClass });

  if (!result.ok) {
    throw new TypeError(`Invalid lock key ${lockClass}/${id}: ${result.code}`);
  }

  return result.key;
};

const INSTANCE_GATE_KEY_ID = 0;

// The instance gate is the only lock with a fixed key. Catalog and job keys carry an id of their own
// (a tenant or job hash, or 0 where there is no tenancy), so callers build them with createLockKey.
export const instanceGateLockKey = lockKeyOf({ id: INSTANCE_GATE_KEY_ID, lockClass: lockClasses.instanceGate });
