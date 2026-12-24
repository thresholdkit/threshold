# @thresholdkit/postgres

PostgreSQL storage for Threshold: connection pools, migration tracks, storage preparation and the tenant transactions that the engine uses. Install it in the service that connects to PostgreSQL.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/postgres.svg)](https://www.npmjs.com/package/@thresholdkit/postgres) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/postgres
```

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
| `prepared(query)`                                   | Marks a select for the pool to [prepare](#prepared-statements)                                                  |
| `prepareStorage({ components, db, mode, scoping })` | Checks or applies pending migrations for the tracks. `mode` is `reconcileModes.check` or `reconcileModes.apply` |
| `migrateTracks`, `preflight`                        | Applies the migrations of each track; checks the state of each track's ledger                                   |
| `createTenantStorage({ binding, pool, schema })`    | Builds the engine's `EngineStorage` port on a pool                                                              |
| `instanceGate`                                      | The engine's `InstanceGate` port. It never waits                                                                |
| `TenantBinding`, `TrackScoping`                     | Types for binding a tenant to a transaction, and for scoping tracks                                             |
| `defineComponentDescriptor(descriptor)`             | Declares a migration track: its name, schema, tenancy and migration provider                                    |
| `ComponentDescriptor`, `componentTenancies`         | The type of a migration track, and the tenancies it can have                                                    |
| `catalogLockKey`, `createLockKey`, `lockClasses`    | Advisory lock keys and lock classes                                                                             |
| `anyOf(values)`                                     | `any($1)`: matches a column against a list sent as one parameter                                                |
| `arrayAgg(expression)`                              | A Kysely aggregate: the values in one array, `[]` for no rows                                                   |
| `jsonObjectAgg({ key, value })`                     | A Kysely aggregate: one object from two columns, `{}` for no rows                                               |

### Prepared statements

A pool from `createPool` prepares the queries that `prepared` marks, so Postgres can keep their plan for the connection. It prepares nothing else:

```ts
import { prepared } from "@thresholdkit/postgres";

const board = await prepared(db.selectFrom("boards").select("owner").where("id", "=", id)).executeTakeFirst();
```

Mark a query only when its SQL text never varies, whatever its values. Every text is one more statement on every connection, so do not mark a query with a list that changes length (`in` with a list; `anyOf` is one parameter), with conditions added per call, or with a schema name that changes. Mark the query that you execute with `execute`, `executeTakeFirst` or `executeTakeFirstOrThrow`, not a subquery of it. `pool.query`, callbacks, config objects and cursors are never prepared.

Postgres refuses a prepared statement when a column of its result changed type, when the session no longer has it, or when the session already has its name. It does so before anything runs, and the pool then prepares that SQL no more until you create a new pool. Outside a transaction it sends the query once more, without preparing it. Inside a transaction there is no second try: the query fails with that error. The same error from a statement that a function of your query runs itself is not a refusal, and reaches you unchanged. To log these fallbacks, pass `onPrepareFallback`. It gets the Postgres error and the SQL text, without the parameter values.

Pass `prepareStatements: false` to `createPool` to prepare nothing.

Behind PgBouncer in transaction mode, set `max_prepared_statements` above 0. With 0, switch preparing off, or leave the fallback to take over, at the price of some transactions failing once. After a column of a marked query changes type, run `RECONNECT` on PgBouncer, then restart the app: PgBouncer keeps the old statement until then. Managed poolers are untested.

### Lists and aggregates

Use `anyOf` to match a column against a list. `in` sends one parameter per value, and a statement has at most 65,535:

```ts
import { anyOf } from "@thresholdkit/postgres";

await db.updateTable("boards").set({ owner: to }).where("owner", "=", anyOf(previousOwners)).execute();
```

Use `arrayAgg` when a query only needs to yield a list. An enum or `name` column arrives as text like `{a,b}`, so cast it to text first. An array column fails when a row is null or the lengths differ.

```ts
import { arrayAgg } from "@thresholdkit/postgres";

const { workspaceIds } = await db
  .selectFrom("boards")
  .select((eb) => arrayAgg(eb.ref("workspace_id")).as("workspaceIds"))
  .executeTakeFirstOrThrow();
```

Use `jsonObjectAgg` for an object from two columns. Its values are those JSON holds, so not a date or a bigint:

```ts
import { jsonObjectAgg } from "@thresholdkit/postgres";

const { owners } = await db
  .selectFrom("boards")
  .select((eb) => jsonObjectAgg({ key: eb.ref("id"), value: eb.ref("owner") }).as("owners"))
  .executeTakeFirstOrThrow();
```

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- PostgreSQL 15 or later.
- `kysely` and `pg` are dependencies and are installed with this package.

## Related packages

- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/gateway`](https://www.npmjs.com/package/@thresholdkit/gateway)
- [`@thresholdkit/postgres-testkit`](https://www.npmjs.com/package/@thresholdkit/postgres-testkit)
- [`@thresholdkit/utilities`](https://www.npmjs.com/package/@thresholdkit/utilities)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
