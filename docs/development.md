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

[Trivy](https://trivy.dev) scans the server image for vulnerabilities. It fails on a high or critical vulnerability that has a fix. The scan runs on pull requests, before a release, and daily on the published image. To accept a vulnerability that the image is published with anyway, add an entry to `.trivyignore.yaml` with its `id`, a `statement` of why, and an `expired_at` date when it is looked at again.

To run the scan locally, build the image, save it to a tar file in a temporary directory, and scan that file with the pinned Trivy image:

```sh
docker build -f apps/backend/Dockerfile -t threshold-scan . \
  && dir="$(mktemp -d)" \
  && docker save threshold-scan -o "$dir/image.tar" \
  && docker run --rm -v "$dir:/scan:ro" -v "$PWD/.trivyignore.yaml:/.trivyignore.yaml:ro" \
    ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36 image --input /scan/image.tar \
    --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed \
    --exit-code 1 --ignorefile /.trivyignore.yaml --no-progress
```

## Repository layout

| Path        | Contents                                                           |
| ----------- | ------------------------------------------------------------------ |
| `apps/`     | Apps built from the packages. Never published to npm               |
| `packages/` | Libraries under `@thresholdkit/*`, which go to npm                 |
| `tools/`    | Scripts for code generation, releases and test runs                |
| `docs/`     | Contributor guides, starting with [folder structure](structure.md) |
