import { describe, expect, it } from "vite-plus/test";

import { acceptedSubjects, refusedSubjects } from "../testing/subject.testUtils";
import { createKeySubject, createUserSubject, isKeySubject, isUserSubject, subjectSchema } from "./subject";

describe("subjectSchema", () => {
  it.each(acceptedSubjects)("accepts %j", (subject) => {
    expect(subjectSchema.parse(subject)).toBe(subject);
  });

  it.each(refusedSubjects)("refuses %j", (subject) => {
    expect(subjectSchema.safeParse(subject).success).toBe(false);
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
});
