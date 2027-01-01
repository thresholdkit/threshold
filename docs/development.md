# Development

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

## Repository layout

| Path        | Contents                                                           |
| ----------- | ------------------------------------------------------------------ |
| `apps/`     | Apps built from the packages. Never published to npm               |
| `packages/` | Libraries under `@thresholdkit/*`, which go to npm                 |
| `tools/`    | Scripts for code generation, releases and test runs                |
| `docs/`     | Contributor guides, starting with [folder structure](structure.md) |
