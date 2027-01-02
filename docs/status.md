# Status

Pre-1.0. APIs will change until 1.0. The packages go to npm as prereleases under `@thresholdkit/*`.

## What works

- An app declares its tenants, scopes, modules, actions and routes, and Threshold checks that they fit together.
- Every action is authenticated by an API key and authorized by permissions or ownership before it runs. The status and the description of the API need no key. Keys, roles, role bindings and ownership are managed the same way.
- The gateway's tables have row level security. It protects a server only when its login does not own the tables and cannot bypass it.
- A migration can be applied: its name, checksum and order are checked and it is recorded in a ledger, in one transaction. A dry run makes the same checks and keeps nothing, and a real run executes a migration only if its steps are the ones the server agreed to in the dry run.
- A migration creates [grants](../packages/engine#migrations): boolean, number, enum and enum set, and renames them. A catalog read returns the grants of a version.
- An instance starts from settings and secrets, and runs requests in the process that made it.
- The Community Edition [sets up its database](../apps/backend#set-up-the-database) with `npx @thresholdkit/setup`: the logins, the database, the rights of the server's login and the first owner. Its `recover` gives the instance a [new owner key](../packages/setup#recover-the-owner) when the old one is lost or has leaked.
- The declared routes make an HTTP app, with authentication by API key, input checks and a status for each failure. The app also serves the catalog and the ledger, applies migrations as a stream of JSON lines, and describes itself in an [OpenAPI document](../packages/docs#readme), and shows it on a [page](../packages/docs#the-page) at `/docs`.
- The Community Edition [starts as a server](../apps/backend#develop) over HTTP, creates its first owner on an empty database, answers [`/status`](../packages/server#status), and on `SIGTERM` finishes the requests under way, for up to 10 minutes. Each release publishes it as a [Docker image](docker.md), `ghcr.io/thresholdkit/threshold`.
- The TypeScript SDK, [`@thresholdkit/node`](../packages/node#readme), takes a structure of grants, which its `threshold generate` command writes from a server. A grant name that is not in it does not compile, and throws in plain JavaScript. A reference builds the conditions that its kind allows. It reads the grants of a server with an API key, and fails when a grant of the structure is no longer what the server has.

## What does not work yet

- **No plans, limits or namespaces.** No migration creates them, and a catalog read returns none. A grant can be renamed, but its definition cannot be changed, and it cannot be removed.
- **No entitlement checks.** You cannot ask what a customer may use.
- **No migrations from the SDK.** Its CLI only generates the structure.
- **The SDK only reads grants.** Nothing evaluates a condition.
- **No user sign-in.** Callers authenticate with API keys.

## Goals

- **Your plans live in your repo.** Every change is a migration you review and merge, so you know what changed, when and why.
- **Mistakes break the build, not production.** Every migration is type-checked against your current plans before it runs.
- **All or nothing.** A migration applies completely or not at all, and you can try it with a dry run first.
- **One plan, any customer.** Rules change what a plan gives based on who the customer is, so you don't need a new plan for every variation.
- **Every action is checked.** Nothing reaches your data without passing authentication and permissions first.
- **Runs where you run.** One service on PostgreSQL, next to your app.

Of these, every action is checked today, and applies are all or nothing with a dry run. The others are not built yet.

The [roadmap](../README.md#roadmap) says what comes next.
