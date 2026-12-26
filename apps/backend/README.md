# @thresholdkit/backend

The open backend app. It declares its composition, its tenancy and the migration tracks it runs. [`createThreshold`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) makes from them the instance that authenticates, authorizes and runs requests.

This app is private: it is never published to npm, and it does not start a server yet. Its [setup](#set-up-the-database) prepares a database for it.

## What it does

- `src/composition.ts` declares the composition: no modules, the instance-only structure and the app tenancy. `defineComposition` refuses a combination that does not fit.
- With no modules, the composition has no `routes`. The [outlet](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-outlet) has those on keys, roles, role bindings and ownership. [`createApp`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#serve-the-routes) makes the HTTP app that serves them, and nothing listens on a port yet.
- `src/tenancy.ts` declares the tenancy with `defineTenancy({ schema: z.null() })`: a deployment without tenants.
- `src/setup.ts` runs [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) for this composition. The command of that package, `threshold-setup`, has the composition of this app written out in `packages/setup/src/bin.ts`: change the two together.

## How to

### Set up the database

You need a running PostgreSQL, 15 or later, and the login of an administrator that may create logins and databases. From the root of the repository:

```sh
vp install
vp run setup
```

It asks what it needs, creates the logins and the database, writes the settings to `.env` and the key of the first owner to `owner.key`, both in the root of the repository and ignored by Git. The README of [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) says what it asks, how it runs without a terminal and what it gives each login.

### Run a request

To run a request in your own process and without HTTP, on a database that is [set up](#set-up-the-database), [start the instance](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) once, with `composition`:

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
2. Add it to `modules` in `src/composition.ts`. Its scope kinds must all exist in the structure. The app's structure is `instanceOnly`, so a module may use only the instance scope until the structure changes.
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
│   ├── setup.ts                              # the setup entry of the process
│   ├── composition.ts                        # the composition: modules, structure and tenancy
│   ├── tenancy.ts                            # the tenancy declaration
│   ├── tenancy.test.ts                       # a call keeps the app's null tenant
│   ├── door.integration.test.ts              # integration tests: keys, ownership and apply through the instance
│   ├── documentedRights.integration.test.ts  # integration test: the rights that the gateway's README lists are enough
│   ├── http.integration.test.ts              # integration tests: the HTTP routes with a real key
│   ├── engineRuntime.integration.test.ts     # integration tests: the tracks and the engine against PostgreSQL
│   ├── database.testUtils.ts                 # a migrated database with its first owner and a server's login
│   └── runtime.testUtils.ts                  # the apply request, the pool and the instance of the integration tests
├── package.json
└── vite.config.ts
```

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md)
- [`@thresholdkit/engine`](https://github.com/thresholdkit/threshold/blob/main/packages/engine/README.md)
- [`@thresholdkit/postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md)
- [`@thresholdkit/server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md)
- [`@thresholdkit/setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md)
- [`@thresholdkit/postgres-testkit`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/README.md)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/LICENSE).
