# @thresholdkit/server

The server side of one Threshold instance. This package is responsible for:

- wiring one instance from your composition, the settings and the secrets, and closing it,
- turning the routes of your composition into an HTTP app,
- [preparing the database](#what-a-start-does-to-the-database) when a server starts: migrating or checking it, checking the [login that serves](#the-login-that-serves), and creating the [first owner](#the-first-owner),
- serving that app over Node HTTP, and stopping it after the work under way.

It leaves the rest to others:

- [`settings`](https://github.com/thresholdkit/threshold/tree/main/packages/settings#readme): reading the settings and secrets of an instance.
- [`docs`](https://github.com/thresholdkit/threshold/tree/main/packages/docs#readme): the API documentation of an instance.
- [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md): creating the logins and the database.
- [`boot`](https://github.com/thresholdkit/threshold/blob/main/packages/boot/README.md): the steps that prepare a database.
- [`gateway`](https://github.com/thresholdkit/threshold/tree/main/packages/gateway#readme): what your app is made of, and who may run a request.
- [`engine`](https://github.com/thresholdkit/threshold/tree/main/packages/engine#readme): migration applies, ledger reads and catalog reads.
- [`postgres`](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme): connections, transactions and migrations.

[`startServer`](#listen-and-stop) migrates the database and creates the [first owner](#the-first-owner) before it listens. `createThreshold` does neither.

**Status:** pre-1.0. APIs can change before 1.0.

## Start an instance

Three steps: settings, secrets, instance. The first two are those of [`settings`](https://github.com/thresholdkit/threshold/blob/main/packages/settings/README.md). `createThreshold` does not prepare the database, so before that it must be [migrated](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme) and have its [first owner](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#create-the-first-owner). The [setup](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) does both: in this repository, `npx @thresholdkit/setup` after `vp run -r build`.

To run the example from a checkout: after that setup, save it as `apps/backend/src/example.ts` and run it from the root with the settings and the owner's key:

```sh
cd apps/backend
vpx --env-file=../../.env src/example.ts "$(cat ../../owner.key)"
```

```ts
import { catalogCommands } from "@thresholdkit/engine";
import { defineTenancy, defineComposition, instanceOnly } from "@thresholdkit/gateway";
import { createThreshold } from "@thresholdkit/server";
import { readConfig, readSecrets, settingNames } from "@thresholdkit/settings";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// 1. Settings. A refused configuration names every setting that is wrong.
const settings = readConfig([process.env]);

if (!settings.ok) {
  settings.problems.forEach(({ message, setting }) => console.error(`${setting}: ${message}`));
  process.exit(1);
}

// 2. Secrets. A refused read names every secret that is missing.
const read = await readSecrets({
  locations: { [settingNames.databasePassword]: settings.config.database.password },
  onReadError: ({ key, message }) => console.error(`${key}: ${message}`)
});

if (!read.ok) {
  read.missing.forEach(({ key, message, setting }) => console.error(`${key} from ${setting}: ${message}`));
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

## The instance

`createThreshold` makes the pool, the engine, the storage and the [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request). The composition's tenancy is the one it uses.

- It returns the Door's `act`, `apply` and `run`, `close`, `ping`, and the `composition`. `ping` returns `ok()` when the database answers, and `nook()` with the error as `cause` when it does not, or when the instance is closed. It runs on a connection of its own, so it does not wait for the requests.
- It serves with the `DATABASE_URL` connection. Give it a [login that does not own the tables](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables).
- No connection is opened until a call needs one.
- The password is read when a connection is opened. A password that changed in the database and in its file is in use with the next connection. Until the file holds it, a new connection fails with `28P01`; no restart is needed after.
- `close` waits for the work that holds a connection, then ends every connection. It does not wait for a `ping` that has no answer.

## Serve the routes

`createApp` makes a [Hono](https://hono.dev) app that serves the [root API](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-root-api), which is the [catalog](#catalog) and the routes on keys, roles, role bindings and ownership, the routes of the composition's modules, which together are the composition's `router`, and the [status](#status) paths. With the instance from [above](#start-an-instance), before it is closed:

```ts
import { createApp } from "@thresholdkit/server";

const app = createApp({
  // Told about an unexpected error, with the id that the answer carried.
  onError: ({ error, requestId }) => console.error(`${requestId}: ${error.message}`),
  threshold
});

const response = await app.request("/threshold/v1/roles", { headers: { Authorization: `Bearer ${apiKey}` } });
```

`app.fetch` takes a web `Request` and gives a `Response`, on any runtime that has both. To listen on a port with Node.js, use [`serveApp`](#listen-and-stop).

### Request

| Part       | Rule                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| Credential | `Authorization: Bearer <key>`. A missing or repeated header, or another scheme, is no credential. Never in the query      |
| Target     | `Threshold-Target: instance` or `<kind>:<id>`. Some routes take it from their path, and a header that differs is refused  |
| Body       | JSON with `Content-Type: application/json`, at most 64 KiB, or 4 MiB for an apply. `GET` and `DELETE` bodies are not read |

The two limits are `bodyLimits.other` and `bodyLimits.apply`, exported from the package.

The credential is checked first. A caller without a valid key learns nothing about its target, query or body, and the body is read only after the [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request) has let the request through.

### Answer

A success is `200` with the action's output, or what the route's `respond` returns. Every other answer is `{ "code", "message", "requestId" }`, with `fields` for `invalid_input` and `reason` for `admission_denied`. `message` is the error's declared summary, a fixed sentence with no values. `fields` holds the path of each refused field, never a value. The paths are those of the body or query, or of the action's input when the route's `input` builds it.

Each error is declared once, with its `code`, status and summary. These are all that a route can answer:

| Errors of                   | Declared in                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any request                 | `gateErrors`, `actionErrors` and `httpErrors` of the gateway                                                                                      |
| A route that runs an action | `action.errors` of the route, from [`defineErrors`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#add-an-action) |
| A catalog route             | `action.errors` of the route in `composition.rootApi.getRoutes()`                                                                                 |
| A path of another version   | `httpErrors.unsupportedApiVersion`                                                                                                                |

- `401` comes with `WWW-Authenticate: Bearer`, and `405` with `Allow`.
- A path with a version that the server does not have answers `404` `unsupported_api_version` with `supportedVersions`, such as `["v1"]`. For `/threshold/v2/roles` they are the versions of the root API, and for `/v2/pages` those of the modules' routes: the two are versioned apart. No key is needed. Another unknown path is `not_found`.
- The answer to an unexpected error is `internal_error`, also when an action returns a code that it does not declare. The cause goes to `onError` only.

Every answer has `Threshold-Request-Id`, made by the server, and `Cache-Control: no-store`. An admitted request has one `Threshold-Notice` header for each notice, as `<code>; severity=<severity>[; at=<time>]`, with the code percent-encoded.

### Catalog

These routes are part of the root API.

| Route                                   | Answer                                                              | Permission        |
| --------------------------------------- | ------------------------------------------------------------------- | ----------------- |
| `GET /threshold/v1/catalog?version=<n>` | The catalog at that version, or at the newest one without `version` | `catalog:read`    |
| `GET /threshold/v1/catalog/ledger`      | The applied migrations                                              | `catalog:read`    |
| `POST /threshold/v1/catalog/apply`      | A stream of the apply's messages, one JSON value per line           | `catalog:migrate` |

Each operation of an apply request carries `hash`, the [`hashValue`](https://github.com/thresholdkit/threshold/tree/main/packages/migration-protocol#readme) of its `op`. A request without it is `400`, and a hash that does not match the operation is the `error` line `step_mismatch` with the id of the step.

Send a dry run first. Each `done` line of it has `agreement`, and a real apply sends that of its file as `agreement` beside `checksum`. A real apply without it, and a dry run with it, is `400`. When the file or the last applied migration is not what the dry run saw, the answer is `step_mismatch` without an id. Any instance on the same database and of the same version accepts the agreement of another.

An apply answers `200` with `Content-Type: application/x-ndjson` once the request has passed the Door and its shape is right. What the apply itself refuses, such as a changed checksum, is an `error` line, not a status. Notices and the request id are headers, so they arrive before the first line.

The apply starts when the client reads, and then runs on its own: a slow client does not hold its transaction. A key that was revoked while the request arrived gets one `error` line, `unauthorized`, and nothing is applied, also in a dry run. A client that goes away rolls the apply back, but only until the apply has passed its last authorization check: the commit follows, and nothing stops it.

Read the stream to its end. The request succeeded when there is a `done` line for every file and no `error` line. A dry run answers `done` for each file in turn, and a later file can still be refused, which refuses the whole request. A stream that ends without an `error` line and without a `done` for every file leaves the outcome unknown, and so does an `internal_error` line, because the reply to a commit can be lost. Read the ledger to see whether the migration is there. When the server fails, it cuts the stream off with an error, or answers `500` when no line was sent yet, and tells `onError` as soon as the apply ends, also when the client has stopped reading.

`HEAD` runs the `GET` of the same path, with its key, and answers without the body. A trailing slash makes another path, so `/threshold/v1/roles/` is `404`.

### When an answer is lost

A request can succeed while its answer is lost, for example when the connection drops. Repeating it does not give these two answers again:

- `POST /threshold/v1/keys` (`keys.create`): the secret of the new key is in that answer only. List the keys, revoke the one that nobody holds and create another.
- `POST /threshold/v1/keys/revoke` with `takeOver` (`keys.revoke`): the key is revoked and its scopes belong to the instance owner, but a repeated call answers with an empty list.

### Status

These paths take no key and are outside every version, so no module can take them.

| Route                  | Answer                                                              | HTTP                             |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------- |
| `GET /status`          | Every system, as `{ "db": "up", "requests": "up", "system": "up" }` | `200` when none is `down`        |
| `GET /status/db`       | `{ "status" }`: whether the database answers                        | `200`, or `503` when it does not |
| `GET /status/requests` | `{ "status" }`: whether the process takes new requests              | `200`, or `503` while it drains  |
| `GET /status/system`   | `{ "status" }`: whether the process answers, also while it drains   | `200`                            |

A system is `up`, `down` or `not_configured`. `not_configured` is for an optional system, such as a cache, that was not set up: the server works without it, so the answer stays `200`. No server has an optional system yet. Another system is `not_found`.

Use `/status/system` for a liveness probe, which asks whether to restart the process: a lost database is no reason to. Use `/status` for a readiness probe, which asks whether to send it requests. No answer says why a system is down.

The database has one second to answer, and its answer is given again for one second. All requests share one query. A database that does not answer is `down`, but a busy one is not: it is asked on a connection of its own, and stays `up` while every request connection is taken, so that load alone takes no replica out of service. Once asked, an instance holds that one connection beside `DATABASE_POOL_SIZE`.

## Listen and stop

For an app of its own, one call does everything below, with the [variables of the environment](#variables-of-the-environment):

```ts
import { createEnv } from "@t3-oss/env-core";
import { loginPolicies, ownerPolicies, startServer } from "@thresholdkit/server";
import { serverEnv } from "@thresholdkit/settings";

const env = createEnv({ ...serverEnv, runtimeEnv: process.env });

await startServer({
  composition,
  env,
  loginPolicy: loginPolicies.warn,
  ownerPolicy: ownerPolicies.onStart
});
```

It reads the passwords, [prepares the database](#what-a-start-does-to-the-database), checks the [login that serves](#the-login-that-serves), creates the [first owner](#the-first-owner) when there is none, makes the instance, serves it on `PORT` and stops on `SIGTERM` and `SIGINT`. A secret that cannot be read or a port that is taken is printed with the name of its variable, on `output`, which is the console unless said, and the exit code of the process is `1`. `startServer` reads no file and nothing of the environment: it takes `env`. A stop keeps taking new requests for `gracePeriodMs` before it closes the server, which is 5 seconds unless another number is given.

### What a start does to the database

Before it listens, `startServer` works on the database with the maintenance connection, which it closes again. The two connections name the same database: two names at one host and port are refused before anything connects, and only behind another host or port, such as a connection pooler, may they differ.

1. It migrates the tracks of the composition. With `AUTO_MIGRATE=false` it only checks them, and refuses a database with migrations to run.
2. When the server has a login of its own, a start that migrates gives that login its rights, on a database that was already up to date too. Where a track lists [`updatableColumns`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md#updatable-columns), the login may update only those columns of each table named there. A database that is newer than the server is given no rights, so the login keeps those that it has.
3. It runs the `bootCheck` of each module, in module order. A warning is printed with the module's name, and a refusal ends the start with its code, after the warnings of the modules before it.
4. It checks the [login that serves](#the-login-that-serves).
5. It creates the [first owner](#the-first-owner) when the instance has none.

The first two steps print what they did. The others print only warnings, and a line when the first owner is created, so a check that finds nothing prints nothing. A database that is newer than the server does not stop the start. Servers that start at once on one database wait for each other. The grant of rights gives up after 30 seconds of waiting for a lock, and the start is then refused. A refusal is printed with the setting or the module that it is about, never with a password or a message of the driver, the exit code of the process is `1` and nothing listens.

Keep in mind:

- The maintenance connection must be direct, or go through a pooler in session mode, because the migration lock belongs to the session. Without `DATABASE_MAINTENANCE_URL` this holds for `DATABASE_URL` while `AUTO_MIGRATE` is on.
- In a rolling deploy, a server of the old version that grants while one of the new version migrates might make one of them fail its start. The failed transaction is rolled back, and starting that server again is the remedy.
- A migration can block the queries of servers that are still running.
- A right that a new version narrows with [`updatableColumns`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md#updatable-columns) applies at once to servers that are already running. Stop updating a column in one release, and take it off the list in the next.

With a maintenance connection, the server holds the password of the login that owns the tables, which row level security does not restrict. To keep it away from the server, prepare the database with [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) and start the server with `DATABASE_URL` alone: it starts when no migration is to run and the instance has an owner, and refuses otherwise.

### The login that serves

Row level security protects the gateway's tables only from a login that is not the owner of the tables, not a superuser and has no `BYPASSRLS`. The login should also update no column that a track's [`updatableColumns`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md#updatable-columns) leaves out. A start asks PostgreSQL about the login of `DATABASE_URL`, on a connection of that login, with `AUTO_MIGRATE` on or off. It finds:

| Code                             | The server's login                                                                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `login_is_superuser`             | is a superuser. Nothing else is then said of it                                                                                                                                                                   |
| `login_bypasses_rls`             | has `BYPASSRLS`                                                                                                                                                                                                   |
| `login_owns_tables`              | owns a table or partitioned table in a schema of the composition's tracks or of the migration ledger, or may act as its owner: through the roles it inherits, or after `SET ROLE` to a role that has those rights |
| `login_can_become_superuser`     | may `SET ROLE` to a superuser                                                                                                                                                                                     |
| `login_can_bypass_rls`           | may `SET ROLE` to a role with `BYPASSRLS`                                                                                                                                                                         |
| `login_updates_unlisted_columns` | may update a column that a track does not list, itself or after `SET ROLE`, whoever granted the right                                                                                                             |

`login_updates_unlisted_columns` is not said beside `login_is_superuser` or `login_owns_tables`: fix those first. Before the check, a start that migrates takes back such rights that the owner of the tables granted to the login itself. A table that no track names there may be updated whole, and is no finding. It leaves a right that comes through `public` or another role, or from another grantor, which you revoke yourself. With `AUTO_MIGRATE=false` it changes nothing, so a login that holds wider rights from another version keeps them until a start that migrates, or the [setup](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md), has narrowed them. On a database that is newer than the server this finding is left out: the newer version decides what may be updated. So ship a longer list with a migration when servers of both versions may start: without one, the older server cannot tell that the database is newer.

The check looks at what the login can do now. It does not report `CREATEROLE` or the `ADMIN` option on another role, with which a login could grant itself more: give it neither.

`loginPolicy` says what a finding does, and has no default:

- `loginPolicies.warn` prints a line for each finding, `Warning: <settings>: <what>: <code>`, and the start goes on.
- `loginPolicies.refuse` prints each finding with the settings of the server's connection and ends the start with exit code `1`. No owner, key or key file is made.

The check connects as the server does, with the server's own address and password, also when one login does both. A server that is given one login to migrate and to serve with owns the tables, so the start finds it. A server's login that cannot connect refuses the start with either policy, by the names of the settings that gave its connection. So does a login that does not exist, before a start that migrates changes anything. The [setup](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) warns when the server uses the owner's login, and does not check the login further.

### The first owner

An instance needs an owner: the API key that may do everything. `ownerPolicy` says who may create the first one, and has no default:

| `ownerPolicy`             | A start on an instance without an owner                    | The setup                             |
| ------------------------- | ---------------------------------------------------------- | ------------------------------------- |
| `ownerPolicies.onStart`   | creates it, from `SEED_KEY_HASH` or as a new key           | creates it, from either               |
| `ownerPolicies.setupOnly` | is refused with `not_bootstrapped`, with a seed key or not | creates it, from `SEED_KEY_HASH` only |

- **A new key:** the start writes it to the file at `ROOT_KEY_PATH`, readable by its user only, and never prints it. On Windows the rights of the directory decide who can read it. Without the path it is refused with `root_key_output_missing`. Move the key to a safe place and delete the file. The file system of the path must support hard links.
- **A seed key:** you make the key, and give the server only its hash, in `SEED_KEY_HASH` or in the file that `SEED_KEY_HASH_FILE` names. No file is written. [Make one](#make-a-seed-key).
- **A file in the way:** a start never replaces a file. One at `ROOT_KEY_PATH` refuses a start that is about to write a new key there, with `key_file_in_the_way`. Move or delete it. With a seed key it is not in the way.
- **The directory of the key:** only the server's user should be able to write it. Anyone else who can write there can block a start with a file of their own, or remove or swap the key. If the owner's key is lost or was swapped, the way back is the [`recover`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#recover-the-owner) of your setup command, `npx @thresholdkit/setup recover` for the Community Edition.
- **Several servers** that start at once on one database create one owner. The key is in the file of the one that did: with a file system of its own for each server, look on that server.
- **Logins:** create the owner with the login that owns the tables. One to which row level security applies, such as the server's own of two logins, is refused with `login_not_owner`, which names `DATABASE_MAINTENANCE_URL`. Once there is an owner, this step asks for no particular login.

Once there is an owner, a start makes no key, whatever the policy. When `SEED_KEY_HASH` is set and its key is not the owner's, it prints a warning with `seed_key_ignored`: the setting has no effect. A seed key that is revoked or has an expiry cannot become the first owner, and refuses the start with `seed_key_inactive`.

A start that is refused here makes no owner, no key and no key file. One that fails later does leave them, for example when its port is taken: the owner is made, and the next start goes on with it. If the commit itself fails after the key was written, the file stays. Keep it until the next start: when that says the file is in the way, no owner was made, and you can delete it.

### Make a seed key

A key is `th_sk_` and 32 random bytes in base64url, and its hash is the SHA-256 of that whole text, as 64 hex digits. On Linux and macOS:

```sh
KEY="th_sk_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
if [ "${#KEY}" -eq 49 ]; then
  printf %s "$KEY" | sha256sum | cut -d' ' -f1   # the value of SEED_KEY_HASH
  echo "$KEY"                                    # keep it in your secret manager
else
  echo "No key was made." >&2
fi
```

Where `sha256sum` is missing, as on macOS, use `shasum -a 256` in its place. The length is checked because a failed `openssl` would leave a short text, whose hash no key could ever match. Do not hash with `echo`, which adds a newline: nobody has the key of that hash.

On Windows, in PowerShell:

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $key = 'th_sk_' + [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  $hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes($key))
  -join ($hash | ForEach-Object { $_.ToString('x2') })   # the value of SEED_KEY_HASH
  $key                                                   # keep it in your secret manager
}
```

For `SEED_KEY_HASH_FILE`, write the hash with `Set-Content -Encoding ascii`: `>` of Windows PowerShell 5.1 writes UTF-16, which is refused.

### Variables of the environment

[`createEnv`](https://env.t3.gg/docs/core) of `@t3-oss/env-core` checks them, with `serverEnv` of [`settings`](https://github.com/thresholdkit/threshold/blob/main/packages/settings/README.md#settings): the connection that serves, from `DATABASE_URL` or its parts, `DATABASE_POOL_SIZE`, `PORT`, `API_DOCS`, `AUTO_MIGRATE`, `ROOT_KEY_PATH`, `SEED_KEY_HASH` or `SEED_KEY_HASH_FILE`, and the maintenance connection, from `DATABASE_MAINTENANCE_URL` or its login and password. Without those, the maintenance connection is the one that serves. Every variable that is missing or wrong is printed by its name, never with its value, and the process ends with code `1`. An empty variable counts as not set, and is removed from the record that you pass.

An app adds its own variables in a second `createEnv`, which extends the first:

```ts
import { createEnv } from "@t3-oss/env-core";
import { serverEnv } from "@thresholdkit/settings";
import { z } from "zod";

const server = createEnv({ ...serverEnv, runtimeEnv: process.env });

export const env = createEnv({
  emptyStringAsUndefined: true,
  extends: [server],
  onValidationError: serverEnv.onValidationError,
  runtimeEnv: process.env,
  server: { BILLING_URL: z.url() }
});
```

A composition can bring its documentation as `docs`, a function that makes a Hono app. Both this call and `startServer` call it once and add the app at its own paths, unless `API_DOCS` is `false`. [`withDocs`](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md#add-the-documentation) of `docs` gives a composition with one.

`serveApp` serves an app over HTTP on every address of the host, with [`@hono/node-server`](https://github.com/honojs/node-server). You make the app and hand it over, so you can add to it first. With the instance from [above](#start-an-instance), in place of its last lines:

```ts
import { createApp, serveApp, stopOnSignals } from "@thresholdkit/server";

// The stop aborts it, so that the app knows that it is draining.
const draining = new AbortController();
const app = createApp({
  isDraining: () => draining.signal.aborted,
  onError: ({ error, requestId }) => console.error(`${requestId}: ${error.message}`),
  threshold
});

stopOnSignals({
  onError: ({ error }) => console.error(error.message),
  server: await serveApp({
    app,
    draining,
    onError: ({ error }) => console.error(error.message),
    port: settings.config.port,
    threshold
  })
});
```

It resolves with `{ port, stop }` once it listens, and rejects when it cannot, as when the port is taken. Port `0` takes a free one. When it rejects, close the instance yourself.

| Option          | Meaning                                                  | Default    |
| --------------- | -------------------------------------------------------- | ---------- |
| `gracePeriodMs` | How long a stop still takes new requests                 | 5 seconds  |
| `stopTimeoutMs` | How long a stop waits for requests under way, after that | 10 minutes |

`stop` does this, and a second call returns the same promise:

1. It aborts `draining`. `/status/requests` answers `down`, and with it `/status` answers `503`, while `/status/system` stays `up`. Every answer asks the client to close its connection, while new requests are still taken for the grace period, so that a load balancer can stop sending them.
2. It takes no more connections, and requests under way finish, applies included.
3. After `stopTimeoutMs`, the default being the longest that an apply can run, the connections that are left are cut.
4. It closes the instance.

A connection whose answer had started before the stop can stay open for 5 more seconds, and an answer that a slow client has not fully taken can be cut off.

`stopOnSignals` calls `stop` on `SIGTERM` and `SIGINT`, and returns a function that removes its handlers. A further signal joins the stop under way. It never calls `process.exit`: the process ends when nothing is open, and with code `1` when the stop failed. `serveApp` installs no signal handler itself.

The request and header timeouts are those of Node.js: a client has 60 seconds for the headers and 300 for the whole request. No timeout bounds an answer, so a long apply is not cut off.

A proxy in front of the server should speak HTTP/1.1 to it. HTTP/1.0 cannot mark where a stream ends, so a client of it cannot tell an apply that was cut off from a complete one, except by the missing `done` line.

## Tests

```sh
vp test --project server
vp run test:integration
```

The integration tests need Docker: they start their own PostgreSQL.

## License

[AGPL-3.0-only](./LICENSE)
