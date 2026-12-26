# @thresholdkit/server

The server side of one Threshold instance. This package is responsible for:

- reading the settings of an instance and saying everything that is wrong with them,
- reading its secrets, and picking up a changed secret file,
- wiring one instance from your composition, the settings and the secrets, and closing it,
- turning the routes of your composition into an HTTP app.

It leaves the rest to others:

- [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md): preparing a PostgreSQL database for an instance.
- [`gateway`](https://github.com/thresholdkit/threshold/tree/main/packages/gateway#readme): what your app is made of, and who may run a request.
- [`engine`](https://github.com/thresholdkit/threshold/tree/main/packages/engine#readme): migration applies, ledger reads and catalog reads.
- [`postgres`](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme): connections, transactions and migrations.

It does not listen on a port yet. Starting an instance migrates nothing: [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) does.

**Status:** pre-1.0 and not published to npm. APIs can change before 1.0.

## Start an instance

Three steps: settings, secrets, instance. Before that, the database must be [migrated](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme) and have its [first owner](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#create-the-first-owner). The [setup](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) does both, which in this repository is `vp run setup`.

The package is not published to npm yet, so run the example from a checkout: after that setup, save it as `apps/backend/src/example.ts` and run it from the root with the settings and the owner's key:

```sh
cd apps/backend
vpx --env-file=../../.env src/example.ts "$(cat ../../owner.key)"
```

```ts
import { catalogCommands } from "@thresholdkit/engine";
import { defineTenancy, defineComposition, instanceOnly } from "@thresholdkit/gateway";
import { createSecrets, createThreshold, readConfig, settingNames } from "@thresholdkit/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// 1. Settings. A refused configuration names every setting that is wrong.
const settings = readConfig([process.env]);

if (!settings.ok) {
  settings.problems.forEach(({ message, setting }) => console.error(`${setting}: ${message}`));
  process.exit(1);
}

// 2. Secrets. A refused read names every secret that is missing.
const read = await createSecrets({
  locations: { [settingNames.databasePassword]: settings.config.database.password },
  onReadError: ({ error, key }) => console.error(`${key}: ${error.message}`)
});

if (!read.ok) {
  read.missing.forEach(({ error, key, setting }) => console.error(`${key} from ${setting}: ${error.message}`));
  process.exit(1);
}

// 3. The instance.
const threshold = createThreshold({
  composition: defineComposition({
    modules: [],
    structure: instanceOnly,
    tenancy: defineTenancy({ schema: z.null() })
  }),
  config: settings.config,
  onPoolError: (error) => console.error(error.message),
  secrets: read.secrets
});

console.log(
  await threshold.run({
    action: catalogCommands.ledger,
    credential: process.argv[2] ?? null,
    // Read only after the request is admitted. The ledger takes nothing.
    input: async () => ({ input: {}, ok: true }),
    requestId: randomUUID(),
    target: null
  })
);
await threshold.close();
```

## Settings

`readConfig(sources)` takes a list of records of settings, the strongest first, and reads nothing else: pass it `[process.env]`, or your own objects. It returns either the configuration, with the setting and the source that gave each value of its connections, or the problems, each with the name of its setting and never with a value.

| Setting                                                               | Meaning                                               | Default                    |
| --------------------------------------------------------------------- | ----------------------------------------------------- | -------------------------- |
| `DATABASE_URL`                                                        | The connection that serves requests                   | required, or its parts     |
| `DATABASE_HOST`, `DATABASE_NAME`, `DATABASE_USER`                     | Its host, database and login, as they are             |                            |
| `DATABASE_PORT`                                                       | Its port                                              | 5432                       |
| `DATABASE_SSLMODE`                                                    | Its [`sslmode`](#database-url)                        | not encrypted              |
| `DATABASE_PASSWORD`, `DATABASE_PASSWORD_FILE`                         | Its password                                          |                            |
| `DATABASE_MAINTENANCE_URL`                                            | The connection for work that spans the whole database | the connection that serves |
| `DATABASE_MAINTENANCE_USER`                                           | The login of that connection                          | the login that serves      |
| `DATABASE_MAINTENANCE_PASSWORD`, `DATABASE_MAINTENANCE_PASSWORD_FILE` | Its password                                          |                            |
| `DATABASE_POOL_SIZE`                                                  | Connections that serve requests, at least 7           | 10                         |
| `PORT`                                                                | The port to serve on                                  | 3000                       |

A connection is given as a URL, in parts, or both. With only one login for both connections, it owns the tables and serves requests, so row level security does not protect the gateway's tables. For [that protection](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables), give the server a login that does not own the tables, and the maintenance connection the owner's. A maintenance login has a password of its own: it never takes the server's.

An empty setting counts as not set. A platform may set `DATABASE_PORT` itself: a value that is not a port is refused, also beside a `DATABASE_URL` of the same source.

The pool has a lowest size because a running migration apply holds two connections, and three applies can run at once. A smaller pool would leave no connection for any other request.

### How sources merge

The values of a connection are merged one by one. A URL counts as its parts: the host, the port, the database, the login, the password and the `sslmode`.

- **A source replaces only the values that it gives.** `DATABASE_NAME` over a URL changes the database alone. A URL replaces the host, the port, the database and the login below it, and the password and the `sslmode` when it has them. A URL without a port means 5432.
- **So a password goes with a new host.** A source that names only another host connects there with the password that a weaker source gives.
- **A new address of the server holds for the maintenance connection too,** also over a `DATABASE_MAINTENANCE_URL` of a weaker source, so that the two do not end up on different databases. A maintenance URL of the same or a stronger source keeps its own address.
- **One source gives a value once.** A URL and a part of the same source must agree, and a password is given in exactly one place.
- **A wrong value that a stronger source replaces is no problem.** A URL that is wrong and has an `sslmode` is replaced only when the stronger sources give an `sslmode` too, so that no connection is made with less encryption than asked for.

### Database URL

Percent-encode the user, the password and the database. `sslmode` is the only parameter; any other one is refused.

| `sslmode`                | Connection                                               |
| ------------------------ | -------------------------------------------------------- |
| not set, `disable`       | Not encrypted                                            |
| `no-verify`              | Encrypted, the server's certificate is not checked       |
| `require`, `verify-full` | Encrypted, the certificate and the host name are checked |

Other clients may not check the certificate with `require`; this server always does. For a private certificate authority set `NODE_EXTRA_CA_CERTS`, or choose `no-verify`. `allow`, `prefer` and `verify-ca` are refused, because `pg` and `libpq` read them differently.

## Secrets

`createSecrets` takes the place of each secret from the configuration and gives its value when asked.

- It reads every secret once at the start. A file that is missing or empty stops this first read, and the result names each key and setting.
- After that, a file is read on each `get`, so a changed file is in use with the next one. Nothing polls or watches it. One final newline is not part of the secret.
- A value from the environment or from a URL is never read again.
- When a later read fails or finds the file empty, the last value stays in use and `onReadError` is told.

## The instance

`createThreshold` makes the pool, the engine, the storage and the [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request). The composition's tenancy is the one it uses.

- It returns the Door's `act`, `apply` and `run`, `close` and the `composition`.
- It serves with the `DATABASE_URL` connection. Give it a [login that does not own the tables](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables).
- No connection is opened until a call needs one.
- The password is read when a connection is opened. A password that changed in the database and in its file is in use with the next connection. Until the file holds it, a new connection fails with `28P01`; no restart is needed after.
- `close` waits for the work that holds a connection, then ends every connection.

## Serve the routes

`createApp` makes a [Hono](https://hono.dev) app that serves the [outlet](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-outlet), which is the [catalog](#catalog) and the routes on keys, roles, role bindings and ownership, and the routes of the composition's modules. With the instance from [above](#start-an-instance), before it is closed:

```ts
import { createApp } from "@thresholdkit/server";

const app = createApp({
  // Told about an unexpected error, with the id that the answer carried.
  onError: ({ error, requestId }) => console.error(`${requestId}: ${error.message}`),
  threshold
});

const response = await app.request("/threshold/v1/roles", { headers: { Authorization: `Bearer ${apiKey}` } });
```

`app.fetch` takes a web `Request` and gives a `Response`. Listening on a port is not part of this package yet.

### Request

| Part       | Rule                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| Credential | `Authorization: Bearer <key>`. A missing or repeated header, or another scheme, is no credential. Never in the query      |
| Target     | `Threshold-Target: instance` or `<kind>:<id>`. Some routes take it from their path, and a header that differs is refused  |
| Body       | JSON with `Content-Type: application/json`, at most 64 KiB, or 1 MiB for an apply. `GET` and `DELETE` bodies are not read |

The credential is checked first. A caller without a valid key learns nothing about its target, query or body, and the body is read only after the [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request) has let the request through.

### Answer

A success is `200` with the action's output, or what the route's `respond` returns. Every other answer is `{ "code", "message", "requestId" }`, with `fields` for `invalid_input` and `reason` for `admission_denied`. `message` is the error's declared summary, a fixed sentence with no values. `fields` holds the path of each refused field, never a value. The paths are those of the body or query, or of the action's input when the route's `input` builds it.

Each error is declared once, with its `code`, status and summary. These are all that a route can answer:

| Errors of                   | Declared in                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any request                 | `gateErrors`, `actionErrors` and `httpErrors` of the gateway                                                                                      |
| A route that runs an action | `action.errors` of the route, from [`defineErrors`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#add-an-action) |
| A catalog route             | `errors` of the route in `outletRoutesOf`                                                                                                         |
| A path of another version   | `httpErrors.unsupportedApiVersion`                                                                                                                |

- `401` comes with `WWW-Authenticate: Bearer`, and `405` with `Allow`.
- A path with a version that the server does not have answers `404` `unsupported_api_version` with `supportedVersions`, such as `["v1"]`. For `/threshold/v2/roles` they are the versions of the outlet, and for `/v2/pages` those of the modules' routes: the two are versioned apart. No key is needed. Another unknown path is `not_found`.
- The answer to an unexpected error is `internal_error`, also when an action returns a code that it does not declare. The cause goes to `onError` only.

Every answer has `Threshold-Request-Id`, made by the server, and `Cache-Control: no-store`. An admitted request has one `Threshold-Notice` header for each notice, as `<code>; severity=<severity>[; at=<time>]`, with the code percent-encoded.

### Catalog

These routes are part of the outlet.

| Route                                   | Answer                                                              | Permission        |
| --------------------------------------- | ------------------------------------------------------------------- | ----------------- |
| `GET /threshold/v1/catalog?version=<n>` | The catalog at that version, or at the newest one without `version` | `catalog:read`    |
| `GET /threshold/v1/catalog/ledger`      | The applied migrations                                              | `catalog:read`    |
| `POST /threshold/v1/catalog/apply`      | A stream of the apply's messages, one JSON value per line           | `catalog:migrate` |

An apply answers `200` with `Content-Type: application/x-ndjson` once the request has passed the Door and its shape is right. What the apply itself refuses, such as a changed checksum, is an `error` line, not a status. Notices and the request id are headers, so they arrive before the first line.

The apply starts when the client reads, and then runs on its own: a slow client does not hold its transaction. A client that goes away rolls the apply back, but only until the apply has passed its last authorization check: the commit follows, and nothing stops it.

Read the stream to its end. The request succeeded when there is a `done` line for every file and no `error` line. A dry run answers `done` for each file in turn, and a later file can still be refused, which refuses the whole request. A stream that ends without an `error` line and without a `done` for every file leaves the outcome unknown, and so does an `internalError` line, because the reply to a commit can be lost. Read the ledger to see whether the migration is there. When the server fails, it cuts the stream off with an error and tells `onError` as soon as the apply ends, also when the client has stopped reading.

`HEAD` runs the `GET` of the same path, with its key, and answers without the body. A trailing slash makes another path, so `/threshold/v1/roles/` is `404`.

### When an answer is lost

A request can succeed while its answer is lost, for example when the connection drops. Repeating it does not give these two answers again:

- `POST /threshold/v1/keys` (`keys.create`): the secret of the new key is in that answer only. List the keys, revoke the one that nobody holds and create another.
- `POST /threshold/v1/keys/revoke` with `takeOver` (`keys.revoke`): the key is revoked and its scopes belong to the instance owner, but a repeated call answers with an empty list.

## Tests

```sh
vp test --project server
vp run test:integration
```

The integration tests need Docker: they start their own PostgreSQL.

## License

[AGPL-3.0-only](./LICENSE)
