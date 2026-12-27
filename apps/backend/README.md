# @thresholdkit/backend

The open backend app. It runs the composition of the Community Edition, from [`@thresholdkit/community`](https://github.com/thresholdkit/threshold/blob/main/packages/community/README.md), with its migration tracks. [`createThreshold`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) makes from them the instance that authenticates, authorizes and runs requests.

This app is private: it is never published to npm, and it does not start a server yet. Its [setup](#set-up-the-database) prepares a database for it.

## What it does

- The composition has no modules, the instance-only structure and a tenancy without tenants. `defineComposition` refuses a combination that does not fit.
- With no modules, the composition's `router` has only the routes of the [root API](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-root-api), on keys, roles, role bindings and ownership. [`createApp`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#serve-the-routes) makes the HTTP app that serves them, and nothing listens on a port yet.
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

It asks what it needs, creates the logins and the database, writes the settings to `.env` and the key of the first owner to `owner.key`, both in the root of the repository and ignored by Git. The README of [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) says what it asks, how it runs without a terminal and what it gives each login.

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

Integration tests need PostgreSQL. With Docker running, run them and they start their own PostgreSQL 15 container:

```sh
vp run test:integration
```

The [root README](https://github.com/thresholdkit/threshold/blob/main/README.md#development) covers Podman and the details.

## Layout

```
apps/backend/
├── src/
│   ├── tenancy.test.ts                       # a call keeps the app's null tenant
│   ├── door.integration.test.ts              # integration tests: keys, ownership and apply through the instance
│   ├── documentedRights.integration.test.ts  # integration test: the rights that the gateway's README lists are enough
│   ├── http.integration.test.ts              # integration tests: the HTTP routes with a real key
│   ├── engineRuntime.integration.test.ts     # integration tests: the tracks and the engine against PostgreSQL
│   ├── database.testUtils.ts                 # an instance with its first owner, for the HTTP tests
│   ├── setup.testUtils.ts                    # a migrated database with its first owner and a server's login
│   └── runtime.testUtils.ts                  # the apply request, the pool and the instance of the integration tests
├── package.json
└── vite.config.ts
```

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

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
