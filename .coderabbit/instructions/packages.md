---
id: packages
paths:
  - "packages/*/package.json"
---

Flag:

- A package that `LICENSING.md` lists as MIT that depends on an AGPL package, including in devDependencies. Check each package's `license` field.
- A new package or app without its own `README.md` in the same PR, or without a link from the list one level up.
- An export path beyond the root entry, unless the PR describes a large, scoped feature. Published packages export everything from `src/index.ts`.
- A new dependency that the PR does not explain. Dependencies are added only with agreement.
- A `pnpm` command in scripts. Scripts run through `vp`.
