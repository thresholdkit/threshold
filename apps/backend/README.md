# @thresholdkit/backend

The open backend app. It declares its composition, its tenancy and the migration tracks it runs, and makes the Door that authenticates, authorizes and runs requests.

This app is private: it is never published to npm, and it does not start a server yet.

## What it does

- `src/composition.ts` declares the composition: no modules, the instance-only structure and the app tenancy. `defineThresholdComposition` refuses a combination that does not fit.
- With no modules, the composition's `routes` are those of the gateway's own actions on [keys, roles, role bindings and ownership](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#routes-of-the-built-in-actions). Nothing serves them yet.
- `src/tenancy.ts` declares the tenancy with `defineTenancy({ schema: z.null() })`: a deployment without tenants.
- `src/tracks.ts` builds the migration tracks in the order they run: the engine's, the gateway's, then the track of each module in `modules`.
- `src/defineAppDoor.ts` makes the app's [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request) from the composition, the tenancy and the engine.

## How to

### Run a request

Migrate the database with `tracks`, and make the [first owner](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#create-the-first-owner). Then make the Door once:

```ts
const door = defineAppDoor({ db, pool });

const answer = await door.run({
  command: { type: catalogCommands.ledger },
  credential: apiKey,
  requestId: randomUUID(),
  target: null
});
```

`db` is a Kysely handle that reaches the `gateway` schema. Give it and `pool` a [login that does not own the tables](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables), and migrate and make the first owner with the owner's. `pool` is a pool from `createPool` in `@thresholdkit/postgres`, which the engine uses. The app opens and closes both.

`door.act` runs a gateway action, such as `composition.access.keys.create.name`, and `door.apply` applies migrations. Read all messages of an apply: its transaction runs while they are read. Before the commit, `apply` checks the caller again through `db`, so it needs a second connection while the first one holds the apply. If `db` and `pool` share connections, allow at least two.

### Add a module to the composition

1. Declare the module with `defineThresholdModule` from `@thresholdkit/gateway`.
2. Add it to `modules` in `src/composition.ts`. Its scope kinds must all exist in the structure. The app's structure is `instanceOnly`, so a module may use only the instance scope until the structure changes.
3. If the module has a `track`, it runs with the others: `tracksOf` in `src/tracks.ts` adds it after the built-in tracks. A migration name is a ledger id, so never rename an applied migration: databases then treat it as unapplied.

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
│   ├── composition.ts                        # the composition: modules, structure and tenancy
│   ├── composition.test.ts                   # the routes of the composition
│   ├── tenancy.ts                            # the tenancy declaration
│   ├── tenancy.test.ts                       # a call keeps the app's null tenant
│   ├── tracks.ts                             # the migration tracks, in run order
│   ├── tracks.test.ts                        # the track order and the module tracks
│   ├── defineAppDoor.ts                      # the app's Door
│   ├── defineAppDoor.integration.test.ts     # integration tests: keys, ownership and apply through the Door
│   ├── documentedRights.integration.test.ts  # integration test: the rights that the gateway's README lists are enough
│   ├── engineRuntime.integration.test.ts     # integration tests: the tracks and the engine against PostgreSQL
│   └── runtime.testUtils.ts                  # the apply request and the pool of the integration tests
├── package.json
└── vite.config.ts
```

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md)
- [`@thresholdkit/engine`](https://github.com/thresholdkit/threshold/blob/main/packages/engine/README.md)
- [`@thresholdkit/postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md)
- [`@thresholdkit/postgres-testkit`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres-testkit/README.md)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/LICENSE).
