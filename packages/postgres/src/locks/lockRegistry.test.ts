import { describe, expect, it } from "vite-plus/test";

import {
  createLockKey,
  createPolicyLockKey,
  lockClasses,
  type LockKey,
  lockKeyErrors,
  openLockKeys,
  POLICY_LOCK_CLASS_RANGE
} from "./lockRegistry";

const EXPECTED_FIRST = 100;
const EXPECTED_LAST = 199;
const INT4_MAX = 2_147_483_647;
const OVER_INT4 = 2_147_483_648;
const UNDER_INT4 = -2_147_483_649;
const POLICY_CLASS = 101;
const KEY_ID = 7;
const FRACTIONAL = 1.5;
const POLICY_CLASSES_NEEDED = 3;

describe("lockRegistry", () => {
  it("open lock classes are fixed", () => {
    expect(lockClasses).toStrictEqual({ catalog: 2, instanceGate: 1, jobs: 3 });
  });

  it("the policy range is fixed", () => {
    expect(POLICY_LOCK_CLASS_RANGE).toStrictEqual([EXPECTED_FIRST, EXPECTED_LAST]);
  });

  it("no open class falls inside the policy range", () => {
    const [first, last] = POLICY_LOCK_CLASS_RANGE;

    expect(Object.values(lockClasses).filter((classId) => classId >= first && classId <= last)).toStrictEqual([]);
  });

  it("the policy range holds at least three classes", () => {
    const [first, last] = POLICY_LOCK_CLASS_RANGE;

    expect(last - first + 1).toBeGreaterThanOrEqual(POLICY_CLASSES_NEEDED);
  });

  it("builds the open keys through the validated constructor", () => {
    expect(openLockKeys.instanceGate).toStrictEqual([lockClasses.instanceGate, 0]);
    expect(openLockKeys.catalog).toStrictEqual([lockClasses.catalog, 0]);
    expect(openLockKeys.jobs).toStrictEqual([lockClasses.jobs, 0]);
  });
});

describe("createLockKey", () => {
  it("returns the two-int key", () => {
    expect(createLockKey({ id: KEY_ID, lockClass: lockClasses.jobs })).toStrictEqual({
      key: [lockClasses.jobs, KEY_ID],
      ok: true
    });
    expect(createLockKey({ id: INT4_MAX, lockClass: -1 })).toMatchObject({ ok: true });
  });

  it.each([
    { id: 0, lockClass: OVER_INT4 },
    { id: 0, lockClass: UNDER_INT4 },
    { id: OVER_INT4, lockClass: 1 },
    { id: UNDER_INT4, lockClass: 1 },
    { id: 0, lockClass: FRACTIONAL },
    { id: FRACTIONAL, lockClass: 1 },
    { id: 0, lockClass: Number.NaN }
  ])("rejects $lockClass / $id as not int4", (input) => {
    expect(createLockKey(input)).toStrictEqual({ code: lockKeyErrors.notInt4, ok: false });
  });
});

describe("createLockKey and the policy range", () => {
  it.each([EXPECTED_FIRST, POLICY_CLASS, EXPECTED_LAST])("refuses policy class %s", (lockClass) => {
    expect(createLockKey({ id: KEY_ID, lockClass })).toStrictEqual({ code: lockKeyErrors.reserved, ok: false });
  });

  it("rejects a raw tuple where a LockKey is required", () => {
    const rawKey: [number, number] = [lockClasses.jobs, KEY_ID];

    // @ts-expect-error a raw tuple is not a LockKey
    const typed: LockKey = rawKey;

    expect(typed).toBe(rawKey);
  });
});

describe("createPolicyLockKey", () => {
  it("accepts a class inside the policy range", () => {
    expect(createPolicyLockKey({ id: KEY_ID, lockClass: POLICY_CLASS })).toStrictEqual({
      key: [POLICY_CLASS, KEY_ID],
      ok: true
    });
  });

  it.each([lockClasses.jobs, EXPECTED_FIRST - 1, EXPECTED_LAST + 1])(
    "rejects class %s outside the range",
    (lockClass) => {
      expect(createPolicyLockKey({ id: KEY_ID, lockClass })).toStrictEqual({
        code: lockKeyErrors.notPolicyClass,
        ok: false
      });
    }
  );

  it("still rejects an id that is not int4", () => {
    expect(createPolicyLockKey({ id: OVER_INT4, lockClass: POLICY_CLASS })).toStrictEqual({
      code: lockKeyErrors.notInt4,
      ok: false
    });
  });
});
