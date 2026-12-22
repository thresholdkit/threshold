---
id: packages
paths:
  - "packages/*/package.json"
---

Check each package's `license` field. Flag:

- An MIT package that depends on an AGPL one: see `docs/contributing.md`.
- A new package or app with no README or list link: see `docs/readmes.md`.
- An export path beyond the root entry without a large, scoped feature: see `docs/typescript.md`.
- A `pnpm` command in scripts: see `docs/contributing.md`.
- A new dependency that the PR does not explain.
