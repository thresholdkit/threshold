# @thresholdkit/postgres

PostgreSQL storage for Threshold: connection pools, migration tracks, storage preparation and the tenant transactions that the engine uses. Install it in the service that connects to PostgreSQL.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/postgres/next.svg)](https://www.npmjs.com/package/@thresholdkit/postgres) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/postgres@next
```

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Create a pool and check or apply the engine's migrations before serving requests. The pool needs an `error` listener, because `pg` emits idle-client errors on it:

```ts
import { engineTrack } from "@thresholdkit/engine";
import { createPool, prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { Kysely, PostgresDialect } from "kysely";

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

const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

// Use reconcileModes.check in a service that must not change the schema; it refuses to start while migrations are pending.
const prepared = await prepareStorage({
  components: [engineTrack],
  db,
  mode: reconcileModes.apply,
  scoping: null
});

if (prepared.ok) {
  console.log(`storage ready, state before this run: ${prepared.state}`);
} else {
  console.error(`storage refused: ${prepared.code}`);
  process.exitCode = 1;
}

await db.destroy();
```

## Exports

| Export                                              | What it does                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `createPool({ connection, limits, password })`      | Creates a `pg` pool. The `password` function runs for each new connection                                       |
| `prepareStorage({ components, db, mode, scoping })` | Checks or applies pending migrations for the tracks. `mode` is `reconcileModes.check` or `reconcileModes.apply` |
| `migrateTracks`, `preflight`                        | Applies the migrations of each track; checks the state of each track's ledger                                   |
| `createTenantStorage({ binding, pool, schema })`    | Builds the engine's `EngineStorage` port on a pool                                                              |
| `instanceGate`                                      | The engine's `InstanceGate` port. It never waits                                                                |
| `TenantBinding`, `TrackScoping`                     | Types for binding a tenant to a transaction, and for scoping tracks                                             |
| `ComponentDescriptor`, `componentTenancies`         | Describes a migration track: its name, schema, tenancy and migration provider                                   |
| `catalogLockKey`, `createLockKey`, `lockClasses`    | Advisory lock keys and lock classes                                                                             |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- PostgreSQL 13 or later, because `gen_random_uuid()` is built in from 13. The project's CI runs PostgreSQL 15.
- `kysely` and `pg` are dependencies and are installed with this package.

## Related packages

- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/gateway`](https://www.npmjs.com/package/@thresholdkit/gateway)
- [`@thresholdkit/postgres-testkit`](https://www.npmjs.com/package/@thresholdkit/postgres-testkit)
- [`@thresholdkit/utilities`](https://www.npmjs.com/package/@thresholdkit/utilities)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
