# packages

Libraries under `@thresholdkit/*`, which go to npm. Each package has its own `LICENSE` file: MIT for client packages, AGPL-3.0 for server-side packages. See [LICENSING.md](https://github.com/thresholdkit/threshold/blob/main/LICENSING.md).

[How the packages fit together](https://github.com/thresholdkit/threshold/blob/main/docs/architecture.md) says which one uses which.

| Package                                                            | What it is for                                                                              | License       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------- |
| [`@thresholdkit/boot`](boot/README.md)                             | Steps that prepare an instance: migrations, server rights and the first owner               | AGPL-3.0-only |
| [`@thresholdkit/community`](community/README.md)                   | The composition of the Community Edition                                                    | AGPL-3.0-only |
| [`@thresholdkit/docs`](docs/README.md)                             | Describes the API of an instance and shows it on a page                                     | AGPL-3.0-only |
| [`@thresholdkit/domain`](domain/README.md)                         | Shared constants and types for catalog paths, ops and apply messages                        | MIT           |
| [`@thresholdkit/engine`](engine/README.md)                         | Migration applies, ledger reads and catalog reads for an authorized caller                  | AGPL-3.0-only |
| [`@thresholdkit/gateway`](gateway/README.md)                       | Declares an app and its routes, checks and runs requests, manages keys, roles and ownership | AGPL-3.0-only |
| [`@thresholdkit/lint`](lint/README.md)                             | Oxlint plugin and shared lint configuration                                                 | MIT           |
| [`@thresholdkit/migration-protocol`](migration-protocol/README.md) | Zod schemas and types for the migration apply protocol                                      | MIT           |
| [`@thresholdkit/node`](node/README.md)                             | The Node.js SDK: typed references to the grants of a catalog                                | MIT           |
| [`@thresholdkit/postgres`](postgres/README.md)                     | PostgreSQL storage: pools, migration tracks, tenant transactions and row level security     | AGPL-3.0-only |
| [`@thresholdkit/postgres-testkit`](postgres-testkit/README.md)     | Helpers that run tests against a throwaway PostgreSQL database                              | MIT           |
| [`@thresholdkit/routes`](routes/README.md)                         | Declares HTTP routes, each running one action, and checks them in the types                 | AGPL-3.0-only |
| [`@thresholdkit/server`](server/README.md)                         | Starts one instance and serves its routes                                                   | AGPL-3.0-only |
| [`@thresholdkit/settings`](settings/README.md)                     | Reads the settings and secrets of an instance                                               | AGPL-3.0-only |
| [`@thresholdkit/setup`](setup/README.md)                           | The setup command of the Community Edition                                                  | AGPL-3.0-only |
| [`@thresholdkit/setup-kit`](setup-kit/README.md)                   | Prepares a PostgreSQL database for an instance                                              | AGPL-3.0-only |
| [`@thresholdkit/tsconfig`](tsconfig/README.md)                     | Shared TypeScript compiler presets                                                          | MIT           |
| [`@thresholdkit/utilities`](utilities/README.md)                   | Result outputs, nullable and union types, and time constants                                | MIT           |
