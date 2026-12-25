---
id: tests
paths:
  - "**/*.test.ts"
  - "**/*.typetest.ts"
  - "**/*.misuse.ts"
  - "**/*.benchmark.ts"
---

Review against `docs/testing.md`.

Do not flag these as errors: a compile failure in `*.misuse.ts` (intended), an expected-error comment in a `*.typetest.ts` (intended), or type and lint errors inside `**/fixtures/**` (deliberately broken inputs).

Flag:

- A test that protects no business rule, or two tests that always fail for the same reason: see `docs/testing.md`.
- Several scenarios bundled into one test.
- A result that depends on a query, a constraint, a lock or row level security, and is proven only with a fake.
- A bug fix without a test that fails without the fix.

Do not ask for fewer integration tests to save run time.
