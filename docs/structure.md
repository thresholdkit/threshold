# Folder structure

This guide explains how the repository is laid out and where new code goes.

## Top-level folders

- `apps/`: deployables built from the packages. They run as services and are never published to npm.
- `packages/`: libraries published to npm under `@thresholdkit/*`. Each package has its own `README.md`.
- `tools/`: repository scripts for code generation, releases and test runs.
- `docs/`: one page for each topic, for users and for contributors. [Its README](README.md) lists them.

## Rules for source folders

These rules apply to the `src/` folder of every package and app.

1. **Only `index.ts` sits directly in `src/`.** A reader finds the public entry point at once.
2. **A folder is named after a topic, not a kind of file.** No `utils/`, `helpers/` or `types/`. Those folders collect unrelated code, while a topic name says what is inside.
3. **Code that queries the database lives with its topic.** `database/` holds only the schema: the track, generated types, the typed table handle, column and check helpers, and migrations. A query sits next to the code that uses its result.
4. **Folders go one level deep.** The exceptions are `database/migrations/` and `expressions/` inside the folder that uses it. Deep trees hide files. `expressions/` and migrations are the only places where lint allows raw SQL.
5. **A file is named after its main export.** The file name tells you what to import.
6. **Tests sit beside the code they test.** A test helper used by one folder sits there as `*.testUtils.ts`. A helper used by several folders goes to `testing/`.
7. **`shared/` holds only what several folders use and no topic owns.** Without this limit, `shared/` turns into a dumping ground.
8. **Small packages stay flat.** A package with up to about 8 source files, and every app, keeps its files directly in `src/`. A folder adds nothing until there is something to group.

## Example: `packages/gateway/src`

```
packages/gateway/src/
├── index.ts                    public entry point (rule 1)
├── authorization/              who may do what
│   ├── authorizer.ts
│   └── permissions.ts
├── composition/                actions, modules and the checks that join them
│   └── defineAction.ts
├── database/                   the gateway's schema (rule 3)
│   ├── gatewayTrack.ts         migration track
│   ├── gatewayTables.ts        typed table handle
│   ├── gatewayDb.ts            generated types
│   ├── expressions/            column and check helpers, where raw SQL is allowed (rule 4)
│   └── migrations/             schema changes, applied in order (rule 4)
├── identity/                   subjects and API keys
│   └── subject.ts
├── ownership/                  owner stores
│   └── defineOwnerStore.ts
├── routing/                    HTTP routes: the types that check them, and the root API
│   ├── createRouter.ts
│   └── pathFits.ts
├── shared/                     used by several folders, owned by none (rule 7)
│   └── refused.ts
├── structure/                  scope structure
│   └── defineStructure.ts
├── tenancy/                    tenancy declaration
│   └── defineTenancy.ts
└── testing/                    test helpers used by several folders (rule 6)
    └── testDb.testUtils.ts
```

## Where does my file go?

1. **Is it a deployable or a library?** A deployable goes in `apps/`, a library in `packages/`.
2. **Does it describe a table, its columns or a schema change?** It goes in `database/`. A new schema change goes in `database/migrations/`, named with a timestamp like the others. A migration name is a ledger id, so never rename one that has run.
3. **Does it query the database for one topic?** Put it in that topic's folder. Raw SQL goes only in `expressions/` or `migrations/`.
4. **Is it a test helper?** Used by one folder's tests, it sits beside them as `*.testUtils.ts`. Used by several folders, it goes to `testing/`.
5. **Is it used by several folders, and no topic owns it?** It goes to `shared/`.
6. **None of these fits?** Name the folder after the topic the code serves. Do not create `utils/`.

The migration and raw-SQL rules are enforced by [`@thresholdkit/lint`](https://github.com/thresholdkit/threshold/blob/main/packages/lint/README.md).
