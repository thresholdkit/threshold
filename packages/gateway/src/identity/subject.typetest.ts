import { expectTypeOf } from "vite-plus/test";

import { type Subject, createKeySubject, createUserSubject, isKeySubject, isUserSubject, keyIdFrom } from "./subject";

expectTypeOf<Subject>().toEqualTypeOf<`key:${string}` | `user:${string}`>();

// Each guard narrows a subject to its kind, both ways.
export const narrows = (subject: Subject) => {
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

expectTypeOf(createKeySubject("abc")).toEqualTypeOf<`key:${string}`>();
expectTypeOf(createUserSubject("abc")).toEqualTypeOf<`user:${string}`>();
expectTypeOf(keyIdFrom).parameter(0).toEqualTypeOf<`key:${string}`>();
