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

## Image scan

[Trivy](https://trivy.dev) scans the server image for vulnerabilities. It fails on a high or critical vulnerability that has a fix. The scan runs on pull requests, on `main`, before a release, and daily on the published image. To accept a vulnerability that the image is published with anyway, add an entry to `.trivyignore.yaml` with its `id`, a `statement` of why, and an `expired_at` date when it is looked at again.

To run the scan locally, build the image, then scan it with Trivy installed:

```sh
docker build -f apps/backend/Dockerfile -t threshold-scan .
trivy image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 --ignorefile .trivyignore.yaml threshold-scan
```

## Repository layout

| Path        | Contents                                                           |
| ----------- | ------------------------------------------------------------------ |
| `apps/`     | Apps built from the packages. Never published to npm               |
| `packages/` | Libraries under `@thresholdkit/*`, which go to npm                 |
| `tools/`    | Scripts for code generation, releases and test runs                |
| `docs/`     | Contributor guides, starting with [folder structure](structure.md) |
