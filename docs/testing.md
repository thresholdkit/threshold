# Testing

Read this before adding, moving or deleting a test or a benchmark.

## Test every business case

The goal is that every business scenario and its edge cases are covered, not that there are many tests. Every test has to be maintained, so each one must earn its place.

- Start from what a user or operator does and what must happen: a key is revoked, an owner hands over a project, two servers start at once. Then look for the edge cases of that scenario.
- Before adding a test, name the business rule that would be broken if it failed. If you cannot, do not add it.
- Give each scenario and each edge case its own test, so the name of a failing test says what broke. Several assertions belong together when they describe one outcome, such as a refusal and the row that stayed unchanged.
- Use `it.each` when the cases differ only in their data, with a title that names the case.
- Do not test implementation details, what the compiler already proves, or what a library does.
- Do not test third-party behaviour or generated documentation. Check only that our part is plugged in.
- Run time is no reason to leave a business case out, integration tests included.
- Edge cases to look for, where the scenario has them:
  - empty, one, many, and exactly at a limit
  - missing, malformed or duplicated input
  - expired, revoked, or already done
  - the right row in the wrong scope
  - both orders of a race, a retry, and an abort halfway
  - after a refusal or a rollback: nothing was written

## Every bug gets a test

- Fix a bug together with a test that fails without the fix, so the bug cannot come back.
- Name the test after the behaviour that was wrong, and write it at the layer where the bug showed.
- Never delete such a test because it looks like another one, unless the other one also fails without the fix.

## Which layer proves a case

- A decision made in TypeScript alone is proven by a unit test.
- When the result also depends on a query, a constraint, a lock or row level security, prove the case on PostgreSQL. A unit test with a fake does not replace that proof.
- Test a case in both layers only when each can fail on its own. If two tests always fail for the same reason, keep one.

## Layers

| Layer          | Proves                                                                   | Files                                                                                     | Runs with                 |
| -------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------- |
| L1 Types       | What compiles and what does not                                          | `*.typetest.ts` (accepted), `*.misuse.ts` (rejected, each `@ts-expect-error` stating why) | `vp check`                |
| L2 Unit        | One module or a few, with ports faked                                    | `*.test.ts`, `*.test.tsx`                                                                 | `vp test`                 |
| L3 Integration | Queries and business behaviour on PostgreSQL, and what mocks cannot show | `*.integration.test.ts`                                                                   | `vp run test:integration` |
| L4 End to end  | A built server or published command against a real host and database     | `*.e2e.test.ts`                                                                           | `vp run test:e2e`         |
| Benchmark      | How long a behaviour takes at a realistic size                           | `*.benchmark.ts`                                                                          | `vp run test:benchmark`   |

## Where tests live

- Beside the code they check, the layer told by the file suffix. No `test/` folders.
- Helpers shared by tests in one folder: `foo.testUtils.ts`. Helpers for several folders, files whose name the code under test fixes, or a whole helper subsystem: `testing/`. Only tests or the test runner import them.
- A test of a package as a whole (build, packed install, exports) sits beside the module it exercises.
- Test-only files are not part of build output. A new test suffix needs the build config, the test `exclude` in `vite.config.ts`, `knip.json` and lint rules updated in the same change.

## End-to-end tests

- They prove what only a running product can show, such as [two servers of one instance](../apps/backend/src/twoServers.e2e.test.ts). A case that the app in process can show is an integration test.
- A test speaks only the product's own protocol to addresses that it is given. Starting, stopping and inspecting what it talks to, such as with Docker, are steps of [the workflow](../.github/workflows/end-to-end.yml).
- `vp run test:e2e` starts nothing. Its variables of the environment name what is running: the [README of the backend](../apps/backend/README.md#tests) says how to run it.
- A test may run again on the same instance: make new names, assume no empty tables and leave the instance's owner as it was.

## Benchmarks

- Measure a business operation at sizes a customer can reach, such as a request's caller lookup among 100 and among 100,000 keys. Open each file with a short comment on what it measures and what the numbers should show.
- A benchmark proves no behaviour and never replaces a test.
- No unit or integration test asserts a time limit.
- CI neither runs benchmarks nor passes or fails on a number: machines are too noisy. Compare before and after a change on the same machine.
- When a change is made for speed, its pull request states the benchmark's numbers.
- Write them with Vitest's `bench`, as in [`callerReader.benchmark.ts`](../packages/gateway/src/identity/callerReader.benchmark.ts). To compare a change, run `SAVE_BENCHMARK=true vp run test:benchmark` before it: the results are saved under `.vitest/benchmarks/`, which git ignores. A later `vp run test:benchmark` shows them beside the new ones.
- The run starts the same PostgreSQL as the integration tests, with `fsync=off`, so write timings are only relative to each other. Files run one after another.

## Doubles

- A fake of a port that the code under test owns is an ordinary unit test.
- A fake database never matches on SQL text or answers per statement. A test that needs rows from the database is an integration test.
- A fake of the other side of a wire (a stand-in server for a client, or the reverse) must be proven against the real side, or it only proves that two fakes agree.

## Writing tests

- A unit or integration test calls functions. It never runs a command or a built file, and never reaches into another package by path.
- Write literal expected values, not internal constants, so a changed constant fails the test.
- No condition in `expect(...)` or in its matcher: write the expected value in the table of cases, or split the cases.
- The exception is a database schema name: use its constant, in tests too. One test per schema writes the name out, so an accidental rename fails there: `engineTrack.test.ts` for `ENGINE_SCHEMA`, `gatewayTrack.test.ts` for `GATEWAY_SCHEMA` and `migrateTracks.test.ts` for `LEDGER_SCHEMA`.
- Use fictional names and data.
- Comment only a non-obvious why.
- Check fixtures with `satisfies` against the library type.

## Integration tests

- Every Kysely query runs against PostgreSQL in at least one integration test, through the business behaviour that uses it. A query written wrong fails there.
- Assert on business outcomes, not SQL text or database mechanics.
- Rollback, locking and concurrency, constraints and cascades, migration up and down on a disposable database, and index behaviour also belong in integration tests when a behaviour depends on them. Keep each test narrow.
- Open each file with a short comment on the business or database behaviour it proves against PostgreSQL.
- Each test creates its own database and drops it, with the `itWithDatabase` fixture or `withTestDatabase` from [`@thresholdkit/postgres-testkit`](../packages/postgres-testkit/README.md). No compose file.
- Setup that several tests repeat goes in `createItWithDatabase`, which runs it on each test's own database.
- Setup, Docker or Podman: [development guide](development.md).
- The test run starts PostgreSQL via Testcontainers from `tools/postgresContainer.testUtils.ts`, locally and in CI.
- Keep testcontainers out of published packages.
