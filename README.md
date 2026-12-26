# Threshold

[![Checks and unit tests](https://github.com/thresholdkit/threshold/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/thresholdkit/threshold/actions/workflows/ci.yml?query=branch%3Amain) [![Integration tests](https://github.com/thresholdkit/threshold/actions/workflows/integration.yml/badge.svg?branch=main)](https://github.com/thresholdkit/threshold/actions/workflows/integration.yml?query=branch%3Amain)

**Plans and entitlements as code.**

Threshold is being built to decide what each of your customers can use: which features they get and how much of each they can consume. The goal is that you define plans and limits in code, ship them from CI like any other change, and your app asks Threshold instead of hard-coding the rules. It cannot do that yet: [Status](#status) says what works today.

## Status

Pre-1.0. APIs will change until 1.0. The packages are published as prereleases under `@thresholdkit/*`, except `server`, which is not published yet.

What works today:

- An app declares its tenants, scopes, modules, actions and routes, and Threshold checks that they fit together.
- Every request is authenticated by an API key and authorized by permissions or ownership before it runs. Keys, roles, role bindings and ownership are managed the same way.
- The gateway's tables have row level security. It protects a server only when its login does not own the tables and cannot bypass it.
- A migration can be applied: its name, checksum and order are checked and it is recorded in a ledger, in one transaction. A dry run makes the same checks and keeps nothing.
- An instance starts from settings and secrets, and runs requests in the process that made it.
- The Community Edition [sets up its database](apps/backend#set-up-the-database) with `vp run setup`: the logins, the database, the rights of the server's login and the first owner.
- The declared routes make an HTTP app, with authentication by API key, input checks and a status for each failure. The app also serves the catalog and the ledger, applies migrations as a stream of JSON lines, describes itself in an [OpenAPI document](packages/server#api-document), and shows it on a [page](packages/server#api-page) at `/docs`.
- The Community Edition [starts as a server](#start-the-community-edition) over HTTP, answers [`/status`](packages/server#status), and stops on `SIGTERM` without losing work under way.

What does not work yet:

- **Migrations change no catalog.** The kind of each operation is checked, its contents are not, and nothing is written for it. A catalog read returns a version number and no plans, limits, grants or namespaces.
- **No entitlement checks.** You cannot ask what a customer may use.
- **No Docker image.** You run it from this repository with Vite+, and the server does not migrate its database or create the first owner by itself: `vp run setup` does.
- **No CLI and no SDK.**
- **No user sign-in.** Callers authenticate with API keys.

## Start the Community Edition

It runs from this repository, with Node.js 26.10 or later, [Vite+](docs/vite-plus.md) and a PostgreSQL database:

```sh
vp install
vp run setup   # asks for the PostgreSQL administrator, creates what is missing and the first owner's key
vp run start
```

[apps/backend](apps/backend#set-up-the-database) says what the setup asks for, and [then](apps/backend#start-it) what to request.

## How the packages fit together

An app declares its shape with `gateway`, prepares its database with `setup` and starts with `server`. Each package below uses only packages further down the list.

1. [`setup`](packages/setup#readme) prepares a PostgreSQL database for an app's composition.
2. [`server`](packages/server#readme) reads settings and secrets, wires one instance, and serves its routes.
3. [`gateway`](packages/gateway#readme) authenticates and authorizes each request, and owns keys, roles and ownership.
4. [`postgres`](packages/postgres#readme) provides connections, transactions and migration tracks on PostgreSQL.
5. [`engine`](packages/engine#readme) runs applies, ledger reads and catalog reads. It reaches the database through an interface that `postgres` implements.

## Packages

| Package                                                                                              | What it is for                                                                              | License       |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------- |
| [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)                         | Shared constants and types for catalog paths, ops and apply messages                        | MIT           |
| [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)                         | Migration applies, ledger reads and catalog reads for an authorized caller                  | AGPL-3.0-only |
| [`@thresholdkit/gateway`](https://www.npmjs.com/package/@thresholdkit/gateway)                       | Declares an app and its routes, checks and runs requests, manages keys, roles and ownership | AGPL-3.0-only |
| [`@thresholdkit/lint`](https://www.npmjs.com/package/@thresholdkit/lint)                             | Oxlint plugin and shared lint configuration                                                 | MIT           |
| [`@thresholdkit/migration-protocol`](https://www.npmjs.com/package/@thresholdkit/migration-protocol) | Zod schemas and types for the migration apply protocol                                      | MIT           |
| [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)                     | PostgreSQL storage: pools, migration tracks, tenant transactions and row level security     | AGPL-3.0-only |
| [`@thresholdkit/postgres-testkit`](https://www.npmjs.com/package/@thresholdkit/postgres-testkit)     | Helpers that run tests against a throwaway PostgreSQL database                              | MIT           |
| [`@thresholdkit/server`](packages/server#readme)                                                     | Starts one instance and serves its routes. Not published yet                                | AGPL-3.0-only |
| [`@thresholdkit/setup`](packages/setup#readme)                                                       | Prepares a PostgreSQL database for an instance. Not published yet                           | AGPL-3.0-only |
| [`@thresholdkit/tsconfig`](https://www.npmjs.com/package/@thresholdkit/tsconfig)                     | Shared TypeScript compiler presets                                                          | MIT           |
| [`@thresholdkit/utilities`](https://www.npmjs.com/package/@thresholdkit/utilities)                   | Result outputs, nullable and union types, and time constants                                | MIT           |

## Why Threshold

The goals:

- **Your plans live in your repo.** Every change is a migration you review and merge, so you know what changed, when and why.
- **Mistakes break the build, not production.** Every migration is type-checked against your current plans before it runs.
- **All or nothing.** A migration applies completely or not at all, and you can try it with a dry run first.
- **One plan, any customer.** Rules change what a plan gives based on who the customer is, so you don't need a new plan for every variation.
- **Every request is checked.** Nothing reaches your data without passing authentication and permissions first.
- **Runs where you run.** One service on PostgreSQL, next to your app.

Of these, every request is checked today, and applies are all or nothing with a dry run. The others are not built yet.

## Roadmap

Still to come, with no order or date promised:

- operations that change the catalog, and catalog reads that return it;
- entitlement and usage checks;
- an image to run the server;
- the `threshold` CLI and a TypeScript SDK, where every migration is checked by the compiler before it reaches your data.

## Repository layout

| Path        | Contents                                                                        |
| ----------- | ------------------------------------------------------------------------------- |
| `apps/`     | Apps built from the packages. Never published to npm                            |
| `packages/` | Libraries under `@thresholdkit/*`, published to npm except `server` and `setup` |
| `tools/`    | Scripts for code generation, releases and test runs                             |
| `docs/`     | Contributor guides, starting with [folder structure](docs/structure.md)         |

## Development

Threshold uses [Vite+](https://viteplus.dev) (`vp`) for every command. Vite+ drives pnpm as the package manager, and the project uses Node.js 26.

```sh
vp install          # install dependencies
vp check --fix      # format, lint and type check
vp test             # run tests
vp run test:integration  # run integration tests against PostgreSQL
vp run test:benchmark    # time business operations; not part of the checks or CI
```

Integration tests, benchmarks and `vp run gen:db` start a throwaway PostgreSQL 15 container with [Testcontainers](https://node.testcontainers.org), so they need Docker running.

With rootless Podman, point Testcontainers at the Podman socket before running them:

```sh
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock
```

## License

The server-side packages (`engine`, `gateway`, `postgres`, `server` and `setup`) are licensed under the [GNU Affero General Public License v3.0](LICENSE). Client packages that you embed in your own applications, such as `utilities` and `migration-protocol`, are MIT-licensed. [LICENSING.md](LICENSING.md) lists which packages use which license; every package also carries its own `LICENSE` file.
