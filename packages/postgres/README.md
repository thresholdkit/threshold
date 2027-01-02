# @thresholdkit/postgres

PostgreSQL storage for Threshold: connection pools, migration tracks, storage preparation, the tenant transactions that the engine uses, and row level security by [named rows](#named-rows). Install it in the service that connects to PostgreSQL.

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

| Export                                                      | What it does                                                                                                          |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `createPool({ connection, limits, password })`              | Creates a `pg` pool. The `password` function runs for each new connection                                             |
| `prepared(query)`                                           | Marks a select for the pool to [prepare](#prepared-statements)                                                        |
| `prepareStorage({ components, db, mode, scoping })`         | Checks or applies pending migrations for the tracks. `mode` is `reconcileModes.check` or `reconcileModes.apply`       |
| `preflightStorage({ components, db, scoping })`             | Reads the state of the ledgers against the tracks, with the policy track of a scoping. It changes nothing             |
| `migrateTracks`, `preflight`                                | Applies the migrations of each track; checks the state of each track's ledger                                         |
| `createTenantStorage({ binding, pool, schema })`            | Builds the engine's `EngineStorage` port on a pool                                                                    |
| `commitWhenOk({ builder, work })`                           | Runs a Kysely transaction that commits only a success, and returns a failure after its rollback                       |
| `instanceGate`                                              | The engine's `InstanceGate` port. It never waits                                                                      |
| `TenantBinding`, `TrackScoping`                             | Types for binding a tenant to a transaction, and for scoping tracks                                                   |
| `defineTenantBinding(binding)`                              | Declares a tenant binding; the tenant it takes is named by `bind` or `catalogLock`, and `null` when neither names one |
| `defineTrackScoping(scoping)`                               | Declares the scoping of tracks: the policy track, how migrations are wrapped, and an optional `reconcile`             |
| `defineComponentDescriptor(descriptor)`                     | Declares a migration track: its name, schema, tenancy and migration provider                                          |
| `ComponentDescriptor`, `componentTenancies`                 | The type of a migration track, and the tenancies it can have                                                          |
| `catalogLockKey`, `createLockKey`, `lockClasses`            | Advisory lock keys and lock classes                                                                                   |
| `waitTransactionLock`, `serverRightsLockKey`                | Waits for an advisory lock until the transaction ends; the lock of the grants to a server's login                     |
| `defineNamedRows({ inTransaction, names, schema, tables })` | Declares [named rows](#named-rows): row level security for the rows that a query names                                |
| `protectNamedRows({ db, policies, schema, table })`         | Gives a table its named-row policies, in the migration that creates it                                                |
| `namedModes`                                                | What a call does with older names in its transaction: `add` or `replace`                                              |
| `anyOf(values)`                                             | `any($1)`: matches a column against a list sent as one parameter                                                      |
| `arrayAgg(expression)`                                      | A Kysely aggregate: the values in one array, `[]` for no rows                                                         |
| `jsonObjectAgg({ key, value })`                             | A Kysely aggregate: one object from two columns, `{}` for no rows                                                     |

### Updatable columns

A track can limit what the server's login may update, table by table. [`boot`](https://github.com/thresholdkit/threshold/blob/main/packages/boot/README.md#prepare-a-database) gives the rights that it declares:

```ts
export const boardsTrack = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: BOARDS_SCHEMA,
  tenancy: componentTenancies.instance,
  updatableColumns: { boards: ["title"], events: [] }
});
```

The server may update only `title` of `boards` and nothing of `events`. A table that is not named may be updated whole. Inserting, reading and deleting are as before. A locking read such as `for update` needs the right to update at least one column, so it is refused on a table with an empty list.

A start of an older version gives its own rights back, unless the newer version also added a migration, which marks the database as newer. Where servers of both versions start, start the new one last.

### Prepared statements

A pool from `createPool` prepares the queries that `prepared` marks, so Postgres can keep their plan for the connection. It prepares nothing else:

```ts
import { prepared } from "@thresholdkit/postgres";

const board = await prepared(db.selectFrom("boards").select("owner").where("id", "=", id)).executeTakeFirst();
```

Mark a query only when its SQL text never varies, whatever its values. Every text is one more statement on every connection, so do not mark a query with a list that changes length (`in` with a list; `anyOf` is one parameter), with conditions added per call, or with a schema name that changes. Mark the query that you execute with `execute`, `executeTakeFirst` or `executeTakeFirstOrThrow`, not a subquery of it. The one exception is a [named read](#named-rows), where you mark what `query` returns. `pool.query`, callbacks, config objects and cursors are never prepared.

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

### Named rows

Named rows are row level security for tables whose rows only a query can tell apart. A query names the values it is about, table by table, and Postgres shows no other rows, also to a query that lost a condition. It catches mistakes in queries. It is not a permission check: a query that names the wrong value gets the wrong rows.

Declare the lists and which columns they are compared with. The schema, table, column and list names are lower case letters, digits and `_`, not starting with a digit, at most 63 characters and 57 for a list:

```ts
import { defineNamedRows, namedModes } from "@thresholdkit/postgres";

export const boardRows = defineNamedRows({
  inTransaction: namedModes.replace,
  names: {
    board_ids: "uuid",
    member_subjects: "varchar",
    public_cards: "flag",
    token_hashes: "bytea",
    workspace_ids: "uuid"
  },
  schema: BOARDS_SCHEMA,
  tables: {
    boards: [
      { column: "id", named: "board_ids", writesAlsoMatch: [{ column: "workspace_id", named: "workspace_ids" }] }
    ],
    cards: [
      { column: "board_id", named: "board_ids" },
      { named: "public_cards", whereNull: "board_id" }
    ],
    members: [
      { column: "board_id", named: "board_ids" },
      { column: "subject", command: "select", named: "member_subjects" }
    ],
    tokens: [{ column: "hash", named: "token_hashes" }],
    webhooks: []
  }
});
```

- A row is visible when one policy of its table matches. A policy with `command: "select"` only reads.
- `writesAlsoMatch` adds what a written row must match too, here the workspace of a board. Its list (`workspace_ids`) does not open the table by itself.
- A `flag` is named with `true` or left out. `whereNull` limits it to the rows where that column is null.
- A table with `[]` never shows the server a row.

Protect each table in the migration that creates it, and give the track the policies. `prepareStorage` then compares every table of the schema with them on each start. A missing, extra or changed policy, row level security switched off, a table or view that is not listed and a listed table that does not exist are refused with `row_security_mismatch`. It repairs nothing, and it does not check a database that is ahead of the code:

```ts
for (const [table, policies] of Object.entries(boardRows.policies.tables)) {
  await protectNamedRows({ db, policies, schema: BOARDS_SCHEMA, table });
}

export const boardsTrack = defineComponentDescriptor({
  name: "boards",
  namedRows: boardRows.policies,
  provider,
  schema: BOARDS_SCHEMA,
  tenancy: componentTenancies.instance
});
```

Read with `readNamed`, which names and reads in one statement, and write inside `withNamed`, which runs a transaction, or joins the one that `db` already is. `readNamedOrThrow` is for a query that always answers one row:

```ts
const cards = await boardRows.readNamed({
  db,
  named: { board_ids: [boardId] },
  query: (db) => db.$extendTables<BoardsDb>().withSchema(BOARDS_SCHEMA).selectFrom("cards").select("title")
});

await boardRows.withNamed({
  db,
  named: { board_ids: [boardId] },
  run: (tx) => tx.$extendTables<BoardsDb>().withSchema(BOARDS_SCHEMA).deleteFrom("cards").execute()
});
```

An update or delete skips an existing row that the call did not name, without an error. Check the number of changed rows when it matters:

```ts
const { numDeletedRows } = await boardRows.withNamed({
  db,
  named: { board_ids: [boardId] },
  run: (tx) =>
    tx
      .$extendTables<BoardsDb>()
      .withSchema(BOARDS_SCHEMA)
      .deleteFrom("cards")
      .where("board_id", "=", boardId)
      .executeTakeFirstOrThrow()
});
```

When a query only learns the names from another read, use `nameFound` inside the `query` of `readNamed`. It reads `found` once, names the listed columns of its rows, and then runs what `read` returns, all in the same statement. The found rows are only reachable through the argument of `read`:

```ts
const titles = await boardRows.readNamed({
  db,
  named: { token_hashes: [hash] },
  query: (db) => {
    const boards = db.$extendTables<BoardsDb>().withSchema(BOARDS_SCHEMA);

    return boardRows.nameFound({
      as: "invite",
      db,
      found: boards.selectFrom("tokens").select("board_id as boardId").where("hash", "=", hash),
      named: { board_ids: "boardId" },
      read: (invite) =>
        boards.selectFrom(invite.as("i")).innerJoin("cards", "cards.board_id", "i.boardId").select("cards.title")
    });
  }
});
```

`as` is the name of the found rows in the statement, so do not use the name of a table that the query reads. `threshold_named_rows` is refused. Calls of `nameFound` nest.

What a table shows depends on what the call named:

| List                                        | Reading its table |
| ------------------------------------------- | ----------------- |
| Named                                       | Shows its rows    |
| Not named, but another list of its table is | Adds no rows      |
| Of a table with no list named               | The query fails   |

- A forgotten table fails with SQLSTATE `22P02`, or `42704` for a query that named nothing on a new connection. It fails when there is a row to hide: if the query's own conditions already exclude every row, it returns nothing.
- A forgotten second list of a table does not fail. The query gets fewer rows.
- A list that several tables use opens all of them: naming another list of one table can leave a second table empty instead of failing.
- An insert of a row that was not named, or an update that changes a named row into one, fails with `42501`. An update or delete of a row that was not named changes nothing.
- A read that locks rows (`for update`, `for share`) gets none that only a `select` policy shows.

Inside a transaction, `inTransaction` decides what happens to earlier names. With `namedModes.replace` each call replaces them all, so a query never sees rows because of an earlier one. With `namedModes.add` they stay until the transaction ends. With `replace`, never run two calls at once in one transaction, with `Promise.all` or otherwise: the second replaces the names of the first, which then finds nothing.

To [prepare](#prepared-statements) a named read, mark what the `query` callback returns: `query: (db) => prepared(...)`. The mark then stands for the whole statement of `readNamed`, so its text must not vary: always name the same lists.

Row level security applies to a login that does not own the tables and has no `BYPASSRLS`. If your server connects as the owner of the tables, or as a superuser, named rows do nothing. Migrate with the owner, and run the server with a second login that may only read and write rows.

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
