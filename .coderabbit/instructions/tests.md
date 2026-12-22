---
id: tests
paths:
  - "**/*.test.ts"
  - "**/*.typetest.ts"
  - "**/*.misuse.ts"
---

Review against `docs/testing.md`.

Do not flag these as errors: a compile failure in `*.misuse.ts` (intended), an expected-error comment in a `*.typetest.ts` (intended), or type and lint errors inside `**/fixtures/**` (deliberately broken inputs).

Flag:

- A behaviour proved twice, at two layers: see `docs/testing.md`.
- An integration test for ordinary query or service behaviour: see `docs/testing.md`.
