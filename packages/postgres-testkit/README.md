# @thresholdkit/postgres-testkit

Test helpers that run code against a new, empty PostgreSQL database and drop it afterwards. Install it as a dev dependency of packages that test against PostgreSQL.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/postgres-testkit.svg)](https://www.npmjs.com/package/@thresholdkit/postgres-testkit) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install --save-dev @thresholdkit/postgres-testkit
```

## Usage

Run a query in a fresh database. The example also uses `kysely` and `vitest`, which your project installs. Set the connection variables first (see Requirements):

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

| Export                                   | What it does                                                                                                                 |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `withTestDatabase(work)`                 | Creates a database named `t_<random>`, runs `work` with `{ connection, db }`, then drops the database, even if `work` throws |
| `TestDatabase`                           | Type of the object that `work` receives                                                                                      |
| `readTestConnection()`, `TestConnection` | Reads the connection settings from the environment; throws if one is missing                                                 |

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
