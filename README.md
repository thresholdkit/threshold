<div align="center">
  <a href="https://www.thresholdkit.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg" />
      <img src="docs/images/logo-light.svg" width="72" alt="Threshold logo" />
    </picture>
  </a>

  <h1>Threshold</h1>

  <p><strong>Plans and entitlements as code.</strong></p>

  <p>
    <a href="#quick-start">Quick start</a> ·
    <a href="#what-works-today">What works today</a> ·
    <a href="docs/README.md">Documentation</a> ·
    <a href="https://www.thresholdkit.com">Website</a>
  </p>

[![Checks](https://img.shields.io/github/actions/workflow/status/thresholdkit/threshold/ci.yml?branch=main&style=flat-square&label=checks)](https://github.com/thresholdkit/threshold/actions/workflows/ci.yml?query=branch%3Amain)
[![npm](https://img.shields.io/npm/v/%40thresholdkit%2Fserver?style=flat-square&label=npm)](https://www.npmjs.com/org/thresholdkit)
[![License](https://img.shields.io/badge/license-AGPL--3.0%20%2F%20MIT-blue?style=flat-square)](LICENSING.md)

</div>

Billing tells you who paid. Threshold is being built to tell your app what each customer can access, use and spend.

You define plans and limits in code, review them like any other change, and ship them from CI. Your app asks Threshold instead of hard-coding the rules. It runs next to your app, as one service on PostgreSQL.

> [!IMPORTANT]
> Threshold is pre-1.0 and cannot decide entitlements yet. What you can run today is the foundation: the server, its access control, the migration ledger and migrations that create and rename grants. APIs will change.

## Quick start

You need Docker. On Linux and macOS:

```sh
docker network create threshold

docker run -d --name threshold-db --network threshold \
  -e POSTGRES_PASSWORD=quickstart postgres:18

docker run -d --name threshold --network threshold --restart on-failure \
  -p 127.0.0.1:3000:3000 \
  -e DATABASE_URL=postgres://postgres:quickstart@threshold-db/postgres \
  -e ROOT_KEY_PATH=/var/lib/threshold/owner.key \
  ghcr.io/thresholdkit/threshold:next
```

After a few seconds, **http://localhost:3000/docs** shows the API. The first start also made the owner's key. Send a request with it:

```sh
echo "Authorization: Bearer $(docker exec threshold cat /var/lib/threshold/owner.key)" |
  curl -H @- http://localhost:3000/threshold/v1/roles
```

This is for trying it out: the server uses the superuser of the database, and warns about it. To keep one running, [use Compose](docs/docker.md), with separate logins and passwords of your own.

Remove it all with `docker rm -f -v threshold threshold-db` and `docker network rm threshold`.

On Windows, run these in WSL, or use the [PowerShell commands](docs/docker.md) for Compose.

## What works today

- 🔐 **Access control.** API keys, roles and ownership. Every action is authorized before it runs.
- 🧾 **All or nothing.** A migration is checked and recorded in one transaction, or tried with a dry run.
- 🧩 **A server of your own.** Declare modules, actions and routes in TypeScript. Most mistakes do not compile, and the rest stop the start.
- 📖 **An API that describes itself.** OpenAPI 3.1, and a page to try it.
- 🏷️ **Typed grant names.** The [TypeScript SDK](packages/node#readme) refuses a grant that its structure lacks, reads grants from a server, and generates the structure from it.

[Status](docs/status.md) has the details, and what does not work yet.

## Roadmap

Still to come, with no order or date promised:

- **Plans and limits.** Today a migration creates and renames grants, and nothing else of a catalog.
- **Entitlement and usage checks,** the question that your app will ask.
- **Migrations in the TypeScript SDK and its CLI,** where the compiler checks every migration before it reaches your data.

## Documentation

- [Run with Docker](docs/docker.md): with passwords of your own, upgrades and a second server
- [Run from source](apps/backend#set-up-the-database): with Node.js and a PostgreSQL of your own
- [How the packages fit together](docs/architecture.md): for a server of your own
- [Keys, roles and ownership](packages/gateway#readme): who may do what
- [Development](docs/development.md) and [contributing](docs/contributing.md): work on Threshold itself

[All documentation](docs/README.md) · [All packages](packages/README.md)

## License

Server-side packages are [AGPL-3.0](LICENSE). The packages that you embed in your own app are MIT. [LICENSING.md](LICENSING.md) lists each one.
