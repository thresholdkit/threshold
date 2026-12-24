import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { acceptedSubjects, refusedSubjects } from "../testing/subject.testUtils";
import {
  createKeySubject,
  createUserSubject,
  isKeySubject,
  isUserSubject,
  keyIdFrom,
  type Subject,
  subjectSchema
} from "./subject";

describe("subjectSchema", () => {
  it.each(acceptedSubjects)("accepts %j", (subject) => {
    expect(subjectSchema.parse(subject)).toBe(subject);
  });

  it.each(refusedSubjects)("refuses %j", (subject) => {
    expect(subjectSchema.safeParse(subject).success).toBe(false);
  });

  it("types the prefix", () => {
    expectTypeOf<Subject>().toEqualTypeOf<`key:${string}` | `user:${string}`>();
  });
});

describe("the two kinds of subject", () => {
  it("creates each with its prefix", () => {
    expect(createKeySubject("abc")).toBe("key:abc");
    expect(createUserSubject("abc")).toBe("user:abc");
  });

  it.each([
    { isKey: true, subject: "key:abc" },
    { isKey: false, subject: "user:abc" },
    { isKey: false, subject: "user:key:abc" }
  ] as const)("tells what kind $subject is", ({ isKey, subject }) => {
    expect(isKeySubject(subject)).toBe(isKey);
    expect(isUserSubject(subject)).toBe(!isKey);
  });

  it("reads the id behind a key subject", () => {
    expect(keyIdFrom("key:abc")).toBe("abc");
  });

  it("narrows a subject to its kind, both ways", () => {
    const check = (subject: Subject) => {
      if (isKeySubject(subject)) {
        expectTypeOf(subject).toEqualTypeOf<`key:${string}`>();
      } else {
        expectTypeOf(subject).toEqualTypeOf<`user:${string}`>();
      }

      if (isUserSubject(subject)) {
        expectTypeOf(subject).toEqualTypeOf<`user:${string}`>();
      } else {
        expectTypeOf(subject).toEqualTypeOf<`key:${string}`>();
      }
    };

    check("key:abc");
    expectTypeOf(createKeySubject("abc")).toEqualTypeOf<`key:${string}`>();
    expectTypeOf(createUserSubject("abc")).toEqualTypeOf<`user:${string}`>();
    expectTypeOf(keyIdFrom).parameter(0).toEqualTypeOf<`key:${string}`>();
  });
});
