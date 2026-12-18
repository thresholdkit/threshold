# @thresholdkit/engine

Threshold engine: runs catalog reads, ledger reads and migration applies for an authorized caller. Install it in the service that handles those calls.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/engine/next.svg)](https://www.npmjs.com/package/@thresholdkit/engine) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/engine/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/engine@next
```

The engine reaches the database through a storage port. `@thresholdkit/postgres` provides the PostgreSQL implementation.

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Compose the engine from a PostgreSQL storage and the tenancy, then run a catalog read. `issue()` marks a call as authorized, and `run()` returns an `unauthorized_call` failure for any call it did not issue:

```ts
import { defineEngine } from "@thresholdkit/engine";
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

const tenancy = defineTenancy({ schema: z.null() });

const { engine, issue } = defineEngine({
  instanceGate,
  storage: createTenantStorage({ binding: tenancy.binding, pool, schema: "engine" })
});

// Call issue() only after your own code has authenticated the caller. run() returns an unauthorized_call failure for any call that issue() did not return.
const call = issue({
  actor: "ops-user-1",
  command: { type: "catalog.read", version: null },
  requestId: randomUUID(),
  tenant: null
});

const result = await engine.run(call);

console.log(result);
```

## Exports

| Export                                                                        | What it does                                                                                                                                                                                        |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `defineEngine({ instanceGate, storage })`                                     | Composes the engine. Returns `{ engine, issue }`: `engine` has `run` and `apply`; `issue(call)` returns an authorized copy of a call. Use `issue` only after your code has authenticated the caller |
| `Engine`, `Authorized`, `RunResult`, `ApplyGuard`                             | Types of the engine, an authorized call, the result of `run`, and the guard for `apply`                                                                                                             |
| `createCommands`, `catalogCommands`                                           | Builds typed command names; the catalog command names                                                                                                                                               |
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
