// Advisory locks of one database share one key space, so every use needs its own class or two uses would block each other.
export type LockKey = readonly [classId: number, key: number];

// Class numbers are frozen once released: replicas of two versions share the key space during a rolling deploy.
export const lockClasses = {
  catalog: 2,
  instanceGate: 1,
  jobs: 3
} as const;

// Reserved for tenancy policies; no open class may fall inside it.
const POLICY_FIRST_CLASS = 100;
const POLICY_LAST_CLASS = 199;

export const POLICY_LOCK_CLASS_RANGE = [POLICY_FIRST_CLASS, POLICY_LAST_CLASS] as const;
