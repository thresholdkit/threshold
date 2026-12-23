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

## Exports

| Export                                            | What it does                                                                                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `withTestDatabase(work)`                          | Creates a database named `t_<random>`, runs `work` with `{ connection, db }`, then drops the database, even if `work` throws |
| `TestDatabase`                                    | Type of the object that `work` receives                                                                                      |
| `itWithDatabase` (from `./vitest`)                | Vitest `it` with a `database` fixture of type `TestDatabase`, made with `withTestDatabase`                                   |
| `createItWithDatabase(prepare)` (from `./vitest`) | Like `itWithDatabase`, plus a `prepared` fixture: `prepare(database)` runs before each test, and its result is `prepared`    |
| `readTestConnection()`, `TestConnection`          | Reads the connection settings from the environment; throws if one is missing                                                 |

`work` must return every connection it takes. If `work` resolves while a transaction or an unawaited query still holds a connection, `withTestDatabase` closes that connection, drops the database and rejects with an error that names the number of leaked connections. A query still running on a closed connection rejects with its own error. If `work` throws, its own error is the one that rejects, even when cleanup also fails.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Connection settings come from the environment variables `INTEGRATION_POSTGRES_HOST`, `INTEGRATION_POSTGRES_PORT`, `INTEGRATION_POSTGRES_USER` and `INTEGRATION_POSTGRES_PASSWORD`.
- The user needs the `CREATEDB` privilege, because each test creates and drops a database.
- PostgreSQL 15 or later.

## Related packages

- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
