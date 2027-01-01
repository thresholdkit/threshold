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
> Threshold is pre-1.0 and cannot decide entitlements yet. What you can run today is the foundation: the server, its access control and the migration ledger. APIs will change.

## Quick start

You need Docker with Compose. On Windows, use the [PowerShell commands](docs/docker.md).

```sh
git clone https://github.com/thresholdkit/threshold.git && cd threshold

(umask 077; set -C; for name in POSTGRES OWNER SERVER; do
  echo "THRESHOLD_${name}_PASSWORD=$(openssl rand -hex 32)"
done > apps/backend/.env)

docker compose -f apps/backend/compose.yaml up -d --wait
```

This writes three random passwords to a file that Git ignores, and starts the published image with its own PostgreSQL. Open **http://localhost:3000/docs** to browse the API. To send requests, [take out the owner's key](docs/docker.md#take-the-key-out) that the first start created.

## What works today

- 🔐 **Access control.** API keys, roles and ownership. Every request is authenticated and authorized before it runs.
- 🧾 **All or nothing.** A migration is checked and recorded in one transaction, or tried with a dry run.
- 🧩 **A server of your own.** Declare modules, actions and routes in TypeScript. What does not fit together does not compile.
- 📖 **An API that describes itself.** OpenAPI 3.1, and a page to try it.

[Status](docs/status.md) has the details, and what does not work yet.

## Roadmap

Still to come, with no order or date promised:

- **Plans, limits and grants.** Today a migration is recorded, but changes no catalog.
- **Entitlement and usage checks,** the question that your app will ask.
- **A CLI and a TypeScript SDK,** where the compiler checks every migration before it reaches your data.

## Documentation

- [Run with Docker](docs/docker.md): start, upgrade, run a second server, build the image
- [Run from source](apps/backend#set-up-the-database): with Node.js and a PostgreSQL of your own
- [How the packages fit together](docs/architecture.md): for a server of your own
- [Keys, roles and ownership](packages/gateway#readme): who may do what
- [Development](docs/development.md) and [contributing](docs/contributing.md): work on Threshold itself

[All documentation](docs/README.md) · [All packages](packages/README.md)

## License

Server-side packages are [AGPL-3.0](LICENSE). The packages that you embed in your own app are MIT. [LICENSING.md](LICENSING.md) lists each one.
