# Contributing

Read this before any change.

## Approvals and publishing

- Ask before modifying a database schema, unless the change is already agreed.
- Ask before adding dependencies.
- Never run a command that writes to npm, approve a deployment, create a GitHub release or push a `v*` tag.

## Working rules

- Use `vp` for every command. Never call `pnpm` directly.
- Never hand-edit generated outputs or dependency folders. Change the source or generator config, then run the generator.
- When you move files, check lint rules, `kysely.config.ts`, type generation and CI, which name some paths. A lint rule whose path no longer matches stops without an error.

## Before you finish

- Run `vp check --fix` after your change.
- Run `vp run knip`; it must be clean.

## Licensing

MIT packages never depend on AGPL packages, including devDependencies of packages that bundle them.
