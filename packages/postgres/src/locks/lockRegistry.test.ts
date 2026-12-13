import { describe, expect, it } from "vite-plus/test";

import { lockClasses, POLICY_LOCK_CLASS_RANGE } from "./lockRegistry";

const [first, last] = POLICY_LOCK_CLASS_RANGE;
const POLICY_CLASSES_NEEDED = 3;
const EXPECTED_FIRST = 100;
const EXPECTED_LAST = 199;

describe("lockRegistry", () => {
  it("open lock classes are fixed", () => {
    expect(lockClasses).toStrictEqual({ catalog: 2, instanceGate: 1, jobs: 3 });
  });

  it("the policy range is fixed", () => {
    expect(POLICY_LOCK_CLASS_RANGE).toStrictEqual([EXPECTED_FIRST, EXPECTED_LAST]);
  });

  it("no open class falls inside the policy range", () => {
    expect(Object.values(lockClasses).filter((classId) => classId >= first && classId <= last)).toStrictEqual([]);
  });

  it("the policy range holds at least three classes", () => {
    expect(last - first + 1).toBeGreaterThanOrEqual(POLICY_CLASSES_NEEDED);
  });
});
