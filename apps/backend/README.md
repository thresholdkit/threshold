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

Integration tests need PostgreSQL. With Docker running, run them and they start their own PostgreSQL 15 container:

```sh
vp run test:integration
```

To use a PostgreSQL server you run yourself, set `INTEGRATION_POSTGRES_HOST`, `INTEGRATION_POSTGRES_PORT`, `INTEGRATION_POSTGRES_USER` and `INTEGRATION_POSTGRES_PASSWORD`. When `INTEGRATION_POSTGRES_HOST` is set, no container starts. The user needs the `CREATEDB` privilege. The [root README](https://github.com/thresholdkit/threshold/blob/main/README.md#development) covers Podman and the details.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/gateway`](../../packages/gateway/README.md)
- [`@thresholdkit/engine`](../../packages/engine/README.md)
- [`@thresholdkit/postgres`](../../packages/postgres/README.md)
- [`@thresholdkit/postgres-testkit`](../../packages/postgres-testkit/README.md)

## License

AGPL-3.0-only. See [LICENSE](../../LICENSE).
