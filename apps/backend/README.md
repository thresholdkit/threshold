# @thresholdkit/backend

The open backend app. It runs the composition of the Community Edition, from [`@thresholdkit/community`](https://github.com/thresholdkit/threshold/blob/main/packages/community/README.md), with its migration tracks. [`createThreshold`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) makes from them the instance that authenticates, authorizes and runs requests.

This app is private: it is never published to npm. It [starts a server](#develop) over HTTP, which [runs with Docker](#run-it-with-docker) too. The server migrates its database when it starts, and creates the [first owner](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-first-owner) when there is none. The [setup](#set-up-the-database) does both too.

## What it does

- The composition has no modules, the instance-only structure and a tenancy without tenants. `defineComposition` refuses a combination that does not fit.
- With no modules, the composition's `router` has only the routes of the [root API](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-root-api), on keys, roles, role bindings and ownership. [`serveApp`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#listen-and-stop) serves them over HTTP.
- `src/main.ts` [starts the server](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#listen-and-stop) for this composition, with the variables that `src/env.ts` checked: it reads the passwords, [prepares the database](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database), warns about a [login that row level security does not hold](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-login-that-serves), creates the first owner when there is none, serves the instance and stops on `SIGTERM` and `SIGINT`.
- The setup command, [`@thresholdkit/setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md), runs the same composition.

## How to

### Set up the database

You need a running PostgreSQL, 15 or later, and the login of an administrator that may create logins and databases. From the root of the repository:

```sh
vp install
vp run -r build
npx @thresholdkit/setup
```

`npx` runs the setup that is built in this repository, so no version is written.

It asks what it needs, creates the logins and the database, writes the settings to `.env` and, unless `SEED_KEY_HASH` is set, the key of the first owner to `owner.key`, both in the root of the repository and ignored by Git. The README of [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) says what it asks, how it runs without a terminal and what it gives each login.

### Develop

On a database that is [set up](#set-up-the-database), from the root:

```sh
vp run dev
```

`vp run dev` builds the packages and runs `src/main.ts` with the variables of the environment and of `.env`; a variable of the environment wins. It prints `Listening on port 3000`, or the port of `PORT`. Then run these in another terminal, from the root.

On Linux and macOS:

```sh
curl http://localhost:3000/status
curl -H "Authorization: Bearer $(cat owner.key)" http://localhost:3000/threshold/v1/roles
curl http://localhost:3000/threshold/v1/openapi.json
```

On Windows, in PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/status
Invoke-RestMethod -Headers @{ Authorization = "Bearer $(Get-Content owner.key)" } http://localhost:3000/threshold/v1/roles
Invoke-RestMethod http://localhost:3000/threshold/v1/openapi.json
```

Move the key to a safe place and delete the file. If it is lost or leaks, `npx @thresholdkit/setup recover` [makes a new one](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#recover-the-owner). The last request gives the [API document of the root API](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md#the-documents). Open http://localhost:3000/docs for the [API page](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md#the-page), where you can try requests with your key. `API_DOCS=false` turns both off.

The server restarts by itself when a file that it uses changes. A package is used as it was built, so after a change in one run `vp run -r build`. A restart does not wait for requests under way, and an apply that has not committed is rolled back. Ctrl+C stops the server.

### Production

Build the app, then run it with Node.js, with its variables in the environment. It reads no file:

```sh
vp install
vp run -r build
node apps/backend/dist/main.mjs
```

Run `node` itself, so that a `SIGTERM` reaches the server: it then lets the requests under way finish and ends with code `0`. `vp run start` runs the same command on an earlier build. A `SIGTERM` to it does not reach the server, which keeps running.

The start migrates the database before it listens. On a database without an owner it also creates one: give it `ROOT_KEY_PATH` for the new key, or `SEED_KEY_HASH` for [your own](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#make-a-seed-key). Give it `DATABASE_MAINTENANCE_URL` for the login that owns the tables, or set `AUTO_MIGRATE=false` and migrate with the setup: [what a start does to the database](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database).

This app states `loginPolicies.warn`: when the login of `DATABASE_URL` is one that row level security [does not hold](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-login-that-serves), such as the login that owns the tables, the start prints a warning and goes on.

A variable that is missing or wrong stops the start: each one is printed by its name, never with its value, and the exit code is `1`.

`src/env.ts` checks the variables. It is where the app adds [its own](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#variables-of-the-environment).

### Run it with Docker

[`compose.yaml`](compose.yaml) runs the published image of the server, `ghcr.io/thresholdkit/threshold`, with its own PostgreSQL. The image is for `linux/amd64` and `linux/arm64`, and a pull needs no login. You need Docker with Compose, and neither Node.js nor Vite+. Run the commands from the root of the repository. Where Windows needs other ones, in PowerShell, both are given. All others are the same on Linux, macOS and Windows.

**Make the passwords.** There are three: for the PostgreSQL superuser, for the login that owns the tables and for the login of the server. Compose reads them from the environment and from `apps/backend/.env`, which Git ignores. This writes the file. It does not replace an existing one, to which you add the three variables yourself.

On Linux and macOS:

```sh
(
  umask 077
  set -C
  for name in POSTGRES OWNER SERVER; do
    echo "THRESHOLD_${name}_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
  done > apps/backend/.env
)
```

On Windows, in PowerShell, where the rights of the directory decide who can read the file:

```powershell
"POSTGRES", "OWNER", "SERVER" | ForEach-Object {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  "THRESHOLD_${_}_PASSWORD=" + [BitConverter]::ToString($bytes).Replace("-", "")
} | Out-File -NoClobber -Encoding ascii apps/backend/.env
```

A password of your own may hold any character. In that file, put it in single quotes, so that Compose leaves a `$` as it is, write a `'` in it as `\'`, and do not end it with a `\`: Compose prints a part of a line that it cannot read. Every `docker compose` command for this file refuses a password that is missing or empty, and names its variable. `docker compose config` prints the three passwords.

**Start.**

```sh
docker compose -f apps/backend/compose.yaml up -d --wait
```

The first start creates the logins and the database. The server then migrates the database, writes the key of the first owner to a volume and listens on `127.0.0.1:3000`. Set `THRESHOLD_PORT` for another port.

The image is the last prerelease, `next`. To stay on one version, set `THRESHOLD_VERSION` to it, such as `0.1.0-alpha.14`, in `apps/backend/.env` beside the passwords.

**Take the key out** of the volume, into `owner.key`, which Git ignores. This replaces no file, and removes the key from the volume only once it is copied.

On Linux and macOS:

```sh
test ! -e owner.key &&
  docker compose -f apps/backend/compose.yaml cp server:/var/lib/threshold/owner.key owner.key &&
  docker compose -f apps/backend/compose.yaml exec server rm /var/lib/threshold/owner.key
```

On Windows, in PowerShell:

```powershell
if (Test-Path owner.key) { "owner.key exists already" } else {
  docker compose -f apps/backend/compose.yaml cp server:/var/lib/threshold/owner.key owner.key
  if ($LASTEXITCODE -eq 0) {
    docker compose -f apps/backend/compose.yaml exec server rm /var/lib/threshold/owner.key
  }
}
```

**Call the API.** The key goes to `curl` through a pipe, because other users of the machine can see its arguments.

On Linux and macOS:

```sh
curl http://localhost:3000/status
echo "Authorization: Bearer $(cat owner.key)" | curl -H @- http://localhost:3000/threshold/v1/roles
```

On Windows, in PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/status
Invoke-RestMethod -Headers @{ Authorization = "Bearer $(Get-Content owner.key)" } http://localhost:3000/threshold/v1/roles
```

**Keep the key.** Move it to a safe place, such as a password manager, and then delete the file. Do not lose it: the setup's [`recover`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#recover-the-owner) needs a connection to PostgreSQL, and this file publishes none.

**Upgrade.** Update the repository first, because the Compose file comes from it. Set the new `THRESHOLD_VERSION` if you use one, then pull the image and start again. The server migrates the database as it starts.

```sh
git pull
docker compose -f apps/backend/compose.yaml pull server
docker compose -f apps/backend/compose.yaml up -d --wait
```

**Build the image yourself,** from this repository, with [`compose.build.yaml`](compose.build.yaml) as a second file. Every later `up` then needs both files too, or Compose goes back to the published image.

```sh
docker compose -f apps/backend/compose.yaml -f apps/backend/compose.build.yaml up -d --build --wait
```

**Run a second server.** Give the port as a range, one port for each. From then on, every `up` command of this section needs the same port range and `--scale server=2`, also for an upgrade or a new password. Without them, Compose goes back to one server.

On Linux and macOS:

```sh
THRESHOLD_PORT=3000-3001 docker compose -f apps/backend/compose.yaml up -d --wait --scale server=2
```

On Windows, in PowerShell:

```powershell
$env:THRESHOLD_PORT = "3000-3001"
docker compose -f apps/backend/compose.yaml up -d --wait --scale server=2
```

**Stop,** and keep the data. The server first finishes the requests under way, which takes up to 10 minutes during an apply:

```sh
docker compose -f apps/backend/compose.yaml stop
```

**Remove everything,** the data and the key volume included. This cannot be undone.

```sh
docker compose -f apps/backend/compose.yaml down --volumes
```

Keep in mind:

- The connection to PostgreSQL inside the Compose network is not encrypted, and PostgreSQL publishes no port. Do not use this file to reach a database on another host.
- The server holds the password of the login that owns the tables, which row level security does not restrict. It needs it to [migrate the database and give its own login the rights](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database) at each start.
- Changing a password variable later does not change the login: the logins are made once, on an empty volume. Change the password in PostgreSQL, such as with `docker compose -f apps/backend/compose.yaml exec postgres psql -U postgres -c '\password threshold_server'`, then the variable, then run `up -d --wait --force-recreate`.
- If the very first start fails while PostgreSQL creates the logins, remove everything and start again: it does not repeat that step on a volume with data.

### Run a request

To run a request in your own process on a database that is [set up](#set-up-the-database), [start the instance](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) once, with `composition`:

```ts
const threshold = createThreshold({ composition, config, onPoolError, secrets });

const answer = await threshold.run({
  action: catalogCommands.ledger,
  credential: apiKey,
  input: async () => ({ input: {}, ok: true }),
  requestId: randomUUID(),
  target: null
});
```

`threshold.act` runs a gateway action, such as `composition.access.keys.create.name`, and `threshold.apply` applies migrations. An apply starts when its first message is read. Read all of them: stopping early rolls back the apply, unless it has passed its last authorization check, after which it commits. `threshold.close` ends the connections.

### Add a module to the composition

1. Declare the module with `defineModule` from `@thresholdkit/gateway`.
2. Add it to `modules` in `packages/community/src/composition.ts`. Its scope kinds must all exist in the structure. The structure is `instanceOnly`, so a module may use only the instance scope until the structure changes.
3. If the module has a `track`, it runs with the others: `composition.tracks` has it after the built-in tracks. A migration name is a ledger id, so never rename an applied migration: databases then treat it as unapplied.

## Tests

Unit tests need no database:

```sh
vp test run apps/backend
```

Integration tests need PostgreSQL. With Docker running, run them and they start their own PostgreSQL 15 and 18 containers:

```sh
vp run test:integration
```

The [root README](https://github.com/thresholdkit/threshold/blob/main/README.md#development) covers Podman and the details.

End-to-end tests show that [two servers](#run-it-with-docker) on one database act as one instance. CI runs them on `linux/amd64` and `linux/arm64`. To run them yourself, make the passwords, start two servers and take the key out, all as [above](#run-it-with-docker). To test your own changes, build the image yourself. Then run these from the root.

On Linux and macOS:

```sh
vp install
export THRESHOLD_E2E_FIRST_URL=http://127.0.0.1:3000
export THRESHOLD_E2E_SECOND_URL=http://127.0.0.1:3001
export THRESHOLD_E2E_OWNER_KEY="$(cat owner.key)"
export THRESHOLD_E2E_OWNER_SUBJECT="$(docker compose -f apps/backend/compose.yaml exec -T postgres \
  psql -U postgres -d threshold -tAc 'SELECT subject FROM gateway.instance_owner')"
vp run test:e2e
```

On Windows, in PowerShell:

```powershell
vp install
$env:THRESHOLD_E2E_FIRST_URL = "http://127.0.0.1:3000"
$env:THRESHOLD_E2E_SECOND_URL = "http://127.0.0.1:3001"
$env:THRESHOLD_E2E_OWNER_KEY = Get-Content owner.key
$env:THRESHOLD_E2E_OWNER_SUBJECT = docker compose -f apps/backend/compose.yaml exec -T postgres `
  psql -U postgres -d threshold -tAc 'SELECT subject FROM gateway.instance_owner'
vp run test:e2e
```

The tests move the ownership of the instance and give it back, and leave keys, roles and migrations behind: run them only on an instance that you can remove.

## Layout

```
apps/backend/
├── Dockerfile                                    # the image of the server, built from the root of the repository
├── compose.yaml                                  # the published image of the server with its PostgreSQL
├── compose.build.yaml                            # beside it, builds the server from this repository
├── postgres-init.sql                             # the logins and the database of that PostgreSQL
├── src/
│   ├── env.ts                                # the variables of the environment, checked
│   ├── main.ts                               # the entry of the server
│   ├── tenancy.test.ts                       # a call keeps the app's null tenant
│   ├── door.integration.test.ts              # integration tests: keys, ownership and apply through the instance
│   ├── documentedRights.integration.test.ts  # integration test: the rights that the gateway's README lists are enough
│   ├── http.integration.test.ts              # integration tests: the HTTP routes with a real key
│   ├── routeAccess.test.ts                   # every route has its policy written down
│   ├── routeAccess.integration.test.ts       # integration tests: who may use each route, with real keys
│   ├── routeAccess.testUtils.ts              # who may use each route, one row for each
│   ├── apiClient.testUtils.ts                # the app over a prepared instance, and a client of it
│   ├── engineRuntime.integration.test.ts     # integration tests: the tracks and the engine against PostgreSQL
│   ├── serve.integration.test.ts             # integration tests: applies and `/status` over a socket
│   ├── main.integration.test.ts              # integration tests: the start, with its settings and its stop
│   ├── twoServers.e2e.test.ts                # end-to-end tests: two running servers act as one instance
│   ├── port.testUtils.ts                     # a free port
│   ├── database.testUtils.ts                 # a migrated database with its first owner and a server's login
│   ├── setup.testUtils.ts                    # a migrated database with its first owner and a server's login
│   ├── proxy.testUtils.ts                    # a way to the database that a test can cut or stall
│   └── runtime.testUtils.ts                  # the apply request, the pool and the instance of the integration tests
├── package.json
└── vite.config.ts
```

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field. The image has its own Node.js, of the version in `.node-version`.

## Related packages

- [`@thresholdkit/community`](https://github.com/thresholdkit/threshold/blob/main/packages/community/README.md)
- [`@thresholdkit/gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md)
- [`@thresholdkit/engine`](https://github.com/thresholdkit/threshold/blob/main/packages/engine/README.md)
- [`@thresholdkit/postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md)
- [`@thresholdkit/server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md)
- [`@thresholdkit/setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md)
- [`@thresholdkit/setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md)
- [`@thresholdkit/postgres-testkit`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/README.md)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/LICENSE).
