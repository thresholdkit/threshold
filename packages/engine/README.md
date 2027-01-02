# @thresholdkit/engine

Threshold engine: runs catalog reads, ledger reads and migration applies for an authorized caller. Install it in the service that handles those calls.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/engine.svg)](https://www.npmjs.com/package/@thresholdkit/engine) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/engine/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/engine
```

The engine reaches the database through a storage port. `@thresholdkit/postgres` provides the PostgreSQL implementation.

## Usage

Compose the engine from a PostgreSQL storage and the tenancy, then run a catalog read. `issue()` marks a call as authorized, and `run()` returns an `unauthorized_call` failure for any call it did not issue:

```ts
import { ENGINE_SCHEMA, defineEngine } from "@thresholdkit/engine";
import { defineTenancy } from "@thresholdkit/gateway";
import { createPool, createTenantStorage, instanceGate } from "@thresholdkit/postgres";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const pool = createPool({
  connection: {
    database: "threshold",
    host: "localhost",
    port: 5432,
    ssl: false,
    user: "threshold_app"
  },
  limits: {
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    max: 10,
    maxLifetimeSeconds: 1_800
  },
  password: async () => process.env.THRESHOLD_DB_PASSWORD ?? ""
});

pool.on("error", (error) => {
  console.error("idle client error", error);
});

const { engine, issue } = defineEngine({
  instanceGate,
  storage: createTenantStorage({ binding: defineTenancy({ schema: z.null() }).binding, pool, schema: ENGINE_SCHEMA })
});

// Call issue() only after your own code has authenticated the caller. run() returns an unauthorized_call failure for any call that issue() did not return.
console.log(
  await engine.run(
    issue({
      actor: "ops-user-1",
      command: { type: "catalog.read", version: null },
      requestId: randomUUID(),
      tenant: null
    })
  )
);
```

## Migrations

An apply runs in one transaction. Each operation of a file comes with its hash, the [`hashValue`](https://github.com/thresholdkit/threshold/tree/main/packages/migration-protocol#readme) of what it says. The engine hashes what it received and refuses the file with `step_mismatch`, naming the first step that differs, before it writes anything.

A run is two requests. A dry run answers each file's `done` with `agreement`: a hash of the checksum, the name, the step hashes and the last applied migration. The execution sends it back, and the engine refuses the file with `step_mismatch`, without a step, when it computes another one, as when steps were dropped or swapped, or something else was applied in between. The engine keeps nothing between the two, so any instance of the same version answers alike. The agreement guards against mistakes, not against a caller that means to imitate it.

Today two operations exist. `grant.create` adds a boolean, number, enum or enum set grant to the new catalog version. `grant.rename` changes the key of a grant that the new version holds, and keeps its definition, so older versions show the new key too. Every version keeps the grants of the one before. Nothing creates plans, limits or namespaces yet.

- A key has 2 to 100 letters, digits and `. _ : -`, and is held by one grant of a version. `__proto__` is refused.
- An enum grant has at least one option, each of 1 to 100 of the same characters and listed once.
- A description has up to 200 characters.
- Integer bounds are safe integers. Decimal bounds have up to 2 decimal places and are smaller than 2^46 either way. A minimum is not above the maximum.
- A rename takes a `from` that the version holds, and a `to` that follows the key rules and that no grant of the version holds. `__proto__` is refused as a `to`. A rename can reuse a key that an earlier rename freed in the same file.

A refused operation answers `already_exists`, or `invalid_configuration` with its issues: that of the key alone, or those of the description, bounds and options together. A rename of a key that the version does not hold answers `unknown_reference`.

## Exports

| Export                                                                        | What it does                                                                                                                                                                                        |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineEngine({ instanceGate, storage })`                                     | Composes the engine. Returns `{ engine, issue }`: `engine` has `run` and `apply`; `issue(call)` returns an authorized copy of a call. Use `issue` only after your code has authenticated the caller |
| `Engine`, `Authorized`, `RunResult`, `ApplyGuard`                             | Types of the engine, an authorized call, the result of `run`, and the guard for `apply`                                                                                                             |
| `catalogCommands`                                                             | The catalog command names                                                                                                                                                                           |
| `EngineCommand`, `ReadCommand`, `LedgerCommand`, `ApplyCommand`, `RunCommand` | Command types                                                                                                                                                                                       |
| `engineTrack`                                                                 | The engine's migration track, for `prepareStorage` in `@thresholdkit/postgres`                                                                                                                      |
| `EngineStorage`, `InstanceGate`, `TenantTransaction`                          | Storage port types the engine depends on                                                                                                                                                            |
| `dbErrorCodes`, `getErrorCode`, `isDataFault`                                 | Helpers for PostgreSQL error codes                                                                                                                                                                  |
| `EngineDB`                                                                    | Type of the engine's database tables                                                                                                                                                                |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- PostgreSQL 15 or later.
- The engine's tables must exist before `run` is called. Create them with `prepareStorage` from `@thresholdkit/postgres`, as shown in that package's usage.

## Related packages

- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)
- [`@thresholdkit/gateway`](https://www.npmjs.com/package/@thresholdkit/gateway)
- [`@thresholdkit/migration-protocol`](https://www.npmjs.com/package/@thresholdkit/migration-protocol)
- [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)
- [`@thresholdkit/utilities`](https://www.npmjs.com/package/@thresholdkit/utilities)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/engine/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
