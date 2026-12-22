# @thresholdkit/backend

The open backend app. It declares its own tenancy and runs the engine through it against PostgreSQL.

This app is private: it is never published to npm, and it does not start a server yet.

## What exists

- `src/tenancy.ts` declares the tenancy with `defineTenancy({ schema: z.null() })`: a deployment without tenants. The engine accepts only a `null` tenant.
- An integration test runs the engine through that tenancy against PostgreSQL. It applies a migration, reads the ledger, and restarts in check mode.

## Layout

```
apps/backend/
├── src/
│   ├── tenancy.ts                         # the tenancy declaration
│   ├── tenancy.test.ts                    # unit tests: no tenant, a null tenant, a rejected tenant
│   └── engineRuntime.integration.test.ts  # integration test: the engine against PostgreSQL
├── package.json
└── vite.config.ts
```

## Tests

Unit tests need no database:

```sh
vp test run apps/backend
```

Integration tests need PostgreSQL. The one in `compose.yaml` is version 17. Choose one way to run them:

- `vp run test:integration:local` starts PostgreSQL in a podman container, runs the integration tests, and removes the container. It needs podman.
- `vp run test:integration` runs against a PostgreSQL that is already running. It reads these variables, with the defaults shown:
  - `INTEGRATION_POSTGRES_HOST`: `127.0.0.1`
  - `INTEGRATION_POSTGRES_PORT`: `54329`
  - `INTEGRATION_POSTGRES_USER`: `threshold`
  - `INTEGRATION_POSTGRES_PASSWORD`: `threshold`

To start the database from `compose.yaml` yourself, run `vp run db:up`, and stop it with `vp run db:down`. The integration tests create and drop a database, so the user needs the `CREATEDB` privilege.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/gateway`](../../packages/gateway/README.md)
- [`@thresholdkit/engine`](../../packages/engine/README.md)
- [`@thresholdkit/postgres`](../../packages/postgres/README.md)
- [`@thresholdkit/postgres-testkit`](../../packages/postgres-testkit/README.md)

## License

AGPL-3.0-only. See [LICENSE](../../LICENSE).
