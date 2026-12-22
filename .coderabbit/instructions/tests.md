---
id: tests
paths:
  - "**/*.test.ts"
  - "**/*.typetest.ts"
  - "**/*.misuse.ts"
---

Test layers: type tests (`*.typetest.ts` accepted, `*.misuse.ts` rejected), unit tests (`*.test.ts`), integration tests (`*.integration.test.ts`, run only by the integration command) and end-to-end tests (`*.e2e.test.ts`).

Flag:

- A behavior proved twice, the second time at a higher layer, unless the higher test checks wiring, a real constraint or a real process that the lower layer cannot.
- An integration test for ordinary query or service behavior. Integration tests are for what mocks cannot prove: rollback, locking, real constraints and cascades.
- A fixture object annotated with a type where `satisfies` against the library type would check it.

Do not flag these as errors: a compile failure in `*.misuse.ts` (intended), an expected-error comment in a `*.typetest.ts` (intended), or type and lint errors inside `**/fixtures/**` (deliberately broken inputs).
