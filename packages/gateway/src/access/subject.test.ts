import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { type Subject, subjectSchema } from "./subject";
import { acceptedSubjects, refusedSubjects } from "./subject.testUtils";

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
