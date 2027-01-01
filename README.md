# Threshold

[![Checks and unit tests](https://github.com/thresholdkit/threshold/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/thresholdkit/threshold/actions/workflows/ci.yml?query=branch%3Amain) [![Integration tests](https://github.com/thresholdkit/threshold/actions/workflows/integration.yml/badge.svg?branch=main)](https://github.com/thresholdkit/threshold/actions/workflows/integration.yml?query=branch%3Amain)

**Plans and entitlements as code.**

Threshold is being built to decide what each of your customers can use: which features they get and how much of each they can consume. The goal is that you define plans and limits in code, ship them from CI like any other change, and your app asks Threshold instead of hard-coding the rules. It cannot do that yet: [Status](#status) says what works today.

## Status

Pre-1.0. APIs will change until 1.0. The packages go to npm as prereleases under `@thresholdkit/*`, except `server` and `docs`, which are not published.

What works today:

- An app declares its tenants, scopes, modules, actions and routes, and Threshold checks that they fit together.
- Every request is authenticated by an API key and authorized by permissions or ownership before it runs. Keys, roles, role bindings and ownership are managed the same way.
- The gateway's tables have row level security. It protects a server only when its login does not own the tables and cannot bypass it.
- A migration can be applied: its name, checksum and order are checked and it is recorded in a ledger, in one transaction. A dry run makes the same checks and keeps nothing.
- An instance starts from settings and secrets, and runs requests in the process that made it.
- The Community Edition [sets up its database](apps/backend#set-up-the-database) with `npx @thresholdkit/setup`: the logins, the database, the rights of the server's login and the first owner. Its `recover` gives the instance a [new owner key](packages/setup#recover-the-owner) when the old one is lost or has leaked.
- The declared routes make an HTTP app, with authentication by API key, input checks and a status for each failure. The app also serves the catalog and the ledger, applies migrations as a stream of JSON lines, and describes itself in an [OpenAPI document](packages/docs#readme), and shows it on a [page](packages/docs#the-page) at `/docs`.
- The Community Edition [starts as a server](#start-the-community-edition) over HTTP, creates its first owner on an empty database, answers [`/status`](packages/server#status), and stops on `SIGTERM` without losing work under way.

What does not work yet:

- **Migrations change no catalog.** The kind of each operation is checked, its contents are not, and nothing is written for it. A catalog read returns a version number and no plans, limits, grants or namespaces.
- **No entitlement checks.** You cannot ask what a customer may use.
- **No published Docker image.** You [build and run it](apps/backend#run-it-with-docker) from this repository.
- **No CLI and no SDK.**
- **No user sign-in.** Callers authenticate with API keys.

## Start the Community Edition

It runs from this repository, with Node.js 26.10 or later, [Vite+](docs/vite-plus.md) and a PostgreSQL database:

```sh
vp install
vp run -r build
npx @thresholdkit/setup   # asks for the PostgreSQL administrator, creates what is missing and the first owner's key
vp run dev
```

[apps/backend](apps/backend#set-up-the-database) says what the setup asks for, [then](apps/backend#develop) what to request, and [how to run it in production](apps/backend#production). It also [runs with Docker](apps/backend#run-it-with-docker), with a PostgreSQL of its own and without the tools above.

## How the packages fit together

An app declares its shape with `gateway`, prepares its database with `setup-kit`, describes its API with `docs` and starts with `server`. Each package below uses only packages further down the list.

1. [`setup`](packages/setup#readme) is the setup command of the Community Edition.
2. [`setup-kit`](packages/setup-kit#readme) prepares a PostgreSQL database for an app's composition.
3. [`boot`](packages/boot#readme) holds the steps that prepare an instance, used by the setup and the server.
4. [`community`](packages/community#readme) declares the composition of the Community Edition.
5. [`docs`](packages/docs#readme) describes the API of a composition.
6. [`server`](packages/server#readme) wires one instance, and serves its routes.
7. [`settings`](packages/settings#readme) reads the settings and secrets of an instance.
8. [`gateway`](packages/gateway#readme) authenticates and authorizes each request, and owns keys, roles and ownership.
9. [`routes`](packages/routes#readme) declares HTTP routes and checks them in the types.
10. [`postgres`](packages/postgres#readme) provides connections, transactions and migration tracks on PostgreSQL.
11. [`engine`](packages/engine#readme) runs applies, ledger reads and catalog reads. It reaches the database through an interface that `postgres` implements.

## Packages

| Package                                                                                              | What it is for                                                                              | License       |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------- |
| [`@thresholdkit/boot`](packages/boot#readme)                                                         | Steps that prepare an instance: migrations, server rights and the first owner               | AGPL-3.0-only |
| [`@thresholdkit/community`](packages/community#readme)                                               | The composition of the Community Edition                                                    | AGPL-3.0-only |
| [`@thresholdkit/docs`](packages/docs#readme)                                                         | Describes the API of an instance and shows it on a page. Not published yet                  | AGPL-3.0-only |
| [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)                         | Shared constants and types for catalog paths, ops and apply messages                        | MIT           |
| [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)                         | Migration applies, ledger reads and catalog reads for an authorized caller                  | AGPL-3.0-only |
| [`@thresholdkit/gateway`](https://www.npmjs.com/package/@thresholdkit/gateway)                       | Declares an app and its routes, checks and runs requests, manages keys, roles and ownership | AGPL-3.0-only |
| [`@thresholdkit/lint`](https://www.npmjs.com/package/@thresholdkit/lint)                             | Oxlint plugin and shared lint configuration                                                 | MIT           |
| [`@thresholdkit/migration-protocol`](https://www.npmjs.com/package/@thresholdkit/migration-protocol) | Zod schemas and types for the migration apply protocol                                      | MIT           |
| [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)                     | PostgreSQL storage: pools, migration tracks, tenant transactions and row level security     | AGPL-3.0-only |
| [`@thresholdkit/postgres-testkit`](https://www.npmjs.com/package/@thresholdkit/postgres-testkit)     | Helpers that run tests against a throwaway PostgreSQL database                              | MIT           |
| [`@thresholdkit/routes`](packages/routes#readme)                                                     | Declares HTTP routes, each running one action, and checks them in the types                 | AGPL-3.0-only |
| [`@thresholdkit/server`](packages/server#readme)                                                     | Starts one instance and serves its routes. Not published yet                                | AGPL-3.0-only |
| [`@thresholdkit/settings`](packages/settings#readme)                                                 | Reads the settings and secrets of an instance                                               | AGPL-3.0-only |
| [`@thresholdkit/setup`](packages/setup#readme)                                                       | The setup command of the Community Edition                                                  | AGPL-3.0-only |
| [`@thresholdkit/setup-kit`](packages/setup-kit#readme)                                               | Prepares a PostgreSQL database for an instance                                              | AGPL-3.0-only |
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
- the `threshold` CLI and a TypeScript SDK, where every migration is checked by the compiler before it reaches your data.

## Repository layout

| Path        | Contents                                                                      |
| ----------- | ----------------------------------------------------------------------------- |
| `apps/`     | Apps built from the packages. Never published to npm                          |
| `packages/` | Libraries under `@thresholdkit/*`, which go to npm except `server` and `docs` |
| `tools/`    | Scripts for code generation, releases and test runs                           |
| `docs/`     | Contributor guides, starting with [folder structure](docs/structure.md)       |

## Development

Threshold uses [Vite+](https://viteplus.dev) (`vp`) for every command. Vite+ drives pnpm as the package manager, and the project uses Node.js 26.

```sh
vp install          # install dependencies
vp check --fix      # format, lint and type check
vp test             # run tests
vp run test:integration  # run integration tests against PostgreSQL
vp run test:benchmark    # time business operations; not part of the checks or CI
```

Integration tests start throwaway PostgreSQL 15 and 18 containers with [Testcontainers](https://node.testcontainers.org), so they need Docker running. Benchmarks and `vp run gen:db` start only a PostgreSQL 15 container.

With rootless Podman, point Testcontainers at the Podman socket before running them:

```sh
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock
```

## License

The server-side packages (`boot`, `community`, `engine`, `gateway`, `postgres`, `routes`, `server`, `settings`, `setup`, `setup-kit` and `docs`) are licensed under the [GNU Affero General Public License v3.0](LICENSE). Client packages that you embed in your own applications, such as `utilities` and `migration-protocol`, are MIT-licensed. [LICENSING.md](LICENSING.md) lists which packages use which license; every package also carries its own `LICENSE` file.
