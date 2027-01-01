# @thresholdkit/postgres-testkit

Test helpers that run code against a new, empty PostgreSQL database and drop it afterwards. Install it as a dev dependency of packages that test against PostgreSQL.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/postgres-testkit.svg)](https://www.npmjs.com/package/@thresholdkit/postgres-testkit) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install --save-dev @thresholdkit/postgres-testkit
```

The `@thresholdkit/postgres-testkit/vitest` export needs `vitest` 5.x, from 5.1.2. It is an optional peer dependency: the root export does not load it.

## Usage

The examples need `kysely` and `vitest` installed in your project.

### With Vitest

`itWithDatabase` is Vitest's `it` with a `database` fixture. Each test that asks for `database` gets a fresh one, dropped after the test:

```ts
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { sql } from "kysely";
import { expect } from "vitest";

itWithDatabase("runs a query against a fresh database", async ({ database: { db } }) => {
  const result = await sql<{ one: number }>`select 1 as one`.execute(db);

  expect(result.rows).toEqual([{ one: 1 }]);
});
```

A test must destructure `database` in its arguments, or no database is created. For table-driven tests use `itWithDatabase.for`, because `.each` does not pass fixtures.

Add your own fixtures with `extend`:

```ts
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { expect } from "vitest";

const itWithAccounts = itWithDatabase.extend<{ accounts: string }>({
  accounts: async ({ database: { db } }, use) => {
    await db.schema.createTable("accounts").addColumn("name", "text").execute();
    await use("accounts");
  }
});

itWithAccounts("sees the accounts table", async ({ accounts, database: { db } }) => {
  const tables = await db.introspection.getTables();

  expect(tables.map((table) => table.name)).toEqual([accounts]);
});
```

Prepare each test's database with `createItWithDatabase`. Its `prepare` runs before every test made from it, even when the test does not read `prepared`, and the test receives what `prepare` returned:

```ts
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { sql } from "kysely";
import { expect } from "vitest";

const itWithAccounts = createItWithDatabase(async ({ db }) => {
  await sql`create table accounts (name text not null)`.execute(db);

  return "accounts";
});

itWithAccounts("sees the prepared table", async ({ database: { db }, prepared }) => {
  const result = await sql<{ name: string }>`select name from accounts`.execute(db);

  expect(prepared).toBe("accounts");
  expect(result.rows).toStrictEqual([]);
});
```

Use `itWithAccounts.for` for table-driven tests, as with `itWithDatabase`. A test that needs an empty database uses `itWithDatabase` instead.

### Without the fixture

Run a query in a fresh database. Set the connection variables first (see Requirements):

```ts
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { sql } from "kysely";
import { expect, it } from "vitest";

it("runs a query against a fresh database", async () => {
  await withTestDatabase(async ({ db }) => {
    const result = await sql<{ one: number }>`select 1 as one`.execute(db);

    expect(result.rows).toEqual([{ one: 1 }]);
  });
});
```

### Row level security: a login like the server's

The `database` handle logs in as the user that creates the tables, and row level security does not apply to a table's owner, or to a superuser. A test that reads through it passes although a policy is missing or wrong. `createItWithServerLogin` adds a `server` handle on the same database: a login of its own that is not the owner, not a superuser and has no `BYPASSRLS`. Write fixtures with `database`, and give `server` to the code under test:

```ts
import { createItWithServerLogin } from "@thresholdkit/postgres-testkit/vitest";
import { sql } from "kysely";
import { expect } from "vitest";

const LIBRARY_SCHEMA = "library";

const itWithLibrary = createItWithServerLogin({
  prepare: async ({ db }) => {
    const books = sql.id(LIBRARY_SCHEMA, "books");

    await db.schema.createSchema(LIBRARY_SCHEMA).execute();
    await sql`create table ${books} (title text, shelf text)`.execute(db);
    await sql`insert into ${books} values ('Atlas', 'open'), ('Ledger', 'closed')`.execute(db);
    await sql`alter table ${books} enable row level security`.execute(db);
    await sql`create policy open_shelf on ${books} using (shelf = 'open')`.execute(db);
  },
  schemas: [LIBRARY_SCHEMA]
});

itWithLibrary("shows the server only the open shelf", async ({ server }) => {
  const { rows } = await sql`select title from ${sql.id(LIBRARY_SCHEMA, "books")}`.execute(server.db);

  expect(rows).toStrictEqual([{ title: "Atlas" }]);
});
```

A test must destructure `server` in its arguments, or no login is created. Without Vitest's fixtures, call `withServerLogin({ database, schemas, work })` inside `withTestDatabase`, after the schemas exist. `work` receives a `TestDatabase` of its own: `server.db`, and `server.connection` for a test that opens its own pool. It must close such a pool before it returns.

In each of `schemas`, the login may select, insert, update and delete rows and use sequences. It gets no privilege to create, alter, drop or truncate a table. It does keep what `PUBLIC` has, so it can create tables in a schema that grants `CREATE` to `PUBLIC`, as the `public` schema of a cluster upgraded from before PostgreSQL 15 can. Functions keep what PostgreSQL grants to every role. Tables and sequences that the owner creates later are covered too, through default privileges, so a migration can run after the login was created. A schema must exist when the login is created.

The role is named `server_<random>`, so tests that run in parallel do not clash, and it is dropped after the test. A role belongs to the whole PostgreSQL server, not to one database, so use a server that is only for tests. A test process that is killed can leave its role behind: such a role can log in and its name is `server_` and 32 hexadecimal digits.

For a test user that is `NOINHERIT` and not a superuser, the cleanup takes back only what the helper granted. If a test grants the role more, drops one of `schemas`, or the role owns something, such as a temporary table, dropping it can fail.

If a test fails and the cleanup fails too, the test's error is the one you get, and the cleanup's is a Node.js warning.

### A seed key

`createSeedKey()` gives `{ key, hash }`: a key as an operator of a Threshold instance makes one, and the SHA-256 of it in hex, for the `SEED_KEY_HASH` of a test.

### Locks and commits

For a test of what happens at once. Each takes the schema and table by name.

- `holdTable({ db, schema, table })` returns a transaction that keeps others from writing the table, until `rollback().execute()`.
- `countLockWaiters({ db, lockType })` is the number of locks of that `pg_locks` type, such as `relation` or `advisory`, that are waited for in the database. Poll it until every participant waits.
- `holdCommits({ db, lockKey, name, schema, table })` makes a commit that inserted into the table wait for the advisory lock of `lockKey`.
- `refuseCommits({ db, name, schema, table })` makes such a commit fail.
- `dropCommitTrigger({ db, name, schema, table })` removes the trigger of either. `name` names the trigger and its function in `public`.

`schemaExists({ db, schema })` says whether the database has the schema. `revokeRows({ role, schema })` is a query that takes every right on the schema's tables from the role: run it with `.execute(db)`.

## Exports

| Export                                                            | What it does                                                                                                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `withTestDatabase(work)`                                          | Creates a database named `t_<random>`, runs `work` with `{ connection, db }`, then drops the database, even if `work` throws |
| `TestDatabase`                                                    | Type of the object that `work` receives                                                                                      |
| `itWithDatabase` (from `./vitest`)                                | Vitest `it` with a `database` fixture of type `TestDatabase`, made with `withTestDatabase`                                   |
| `createItWithDatabase(prepare)` (from `./vitest`)                 | Like `itWithDatabase`, plus a `prepared` fixture: `prepare(database)` runs before each test, and its result is `prepared`    |
| `withServerLogin({ database, schemas, work })`                    | Runs `work` with a handle that logs in as a new role that owns nothing, then drops the role                                  |
| `createItWithServerLogin({ prepare, schemas })` (from `./vitest`) | Like `createItWithDatabase`, plus a `server` fixture, made with `withServerLogin`                                            |
| `readTestConnection()`, `TestConnection`                          | Reads the connection settings from the environment; throws if one is missing                                                 |

`work` must return every connection it takes. If `work` resolves while a transaction or an unawaited query still holds a connection, `withTestDatabase` closes that connection, drops the database and rejects with an error that names the number of leaked connections. A query still running on a closed connection rejects with its own error. If `work` throws, its own error is the one that rejects, even when cleanup also fails.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Connection settings come from the environment variables `INTEGRATION_POSTGRES_HOST`, `INTEGRATION_POSTGRES_PORT`, `INTEGRATION_POSTGRES_USER` and `INTEGRATION_POSTGRES_PASSWORD`.
- The user needs the `CREATEDB` privilege, because each test creates and drops a database. The server login also needs `CREATEROLE`.
- PostgreSQL 15 or later.

## Related packages

- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
