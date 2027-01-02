# @thresholdkit/node

The Node.js SDK for Threshold. A structure describes the grants of a catalog, and the client takes only the names in it: a wrong name does not compile. The client reads the grants from a Threshold server, and the `threshold` command [writes the structure](#generate-the-structure) from it.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/node.svg)](https://www.npmjs.com/package/@thresholdkit/node) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## What works, and what does not

`createThreshold` takes a structure, the host of a server and an API key. `grant` returns a reference to one grant of the structure, which builds the [conditions](#conditions) that its kind allows. `grants` and `definition` [read the server](#read-grants). `threshold generate` [writes the structure](#generate-the-structure).

`threshold migrate new` and `defineMigration` [write a typed migration](#write-a-migration) of the grants, `threshold generate` [types the pending ones](#types-of-pending-migrations), and `threshold migrate latest` [applies them](#apply-migrations).

Not built yet: **nothing evaluates a condition**.

## Install

```sh
npm install @thresholdkit/node
```

## Usage

```ts
import { createThreshold, defineStructure } from "@thresholdkit/node";

const structure = defineStructure({
  grants: {
    "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
    models: { options: ["gpt", "claude", "llama"], type: "enumSet" },
    sso: { type: "boolean" }
  },
  version: 1
});

const th = createThreshold({
  host: "https://threshold.example.com",
  key: process.env.THRESHOLD_KEY ?? "",
  structure
});

const sso = th.grant("sso"); // sends nothing
```

`th.grant("ssso")` does not compile. In plain JavaScript it throws a `ThresholdError` with the code `unknown_grant`.

`defineStructure` checks a structure where it is written, also in a module of its own, and keeps its names and types literal. The [command](#generate-the-structure) writes the module for you.

### Settings

| Setting     | What it is                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `structure` | the grants that the app is written against                                                                         |
| `host`      | an `http` or `https` URL of the server, with the path that it is served under, if any, and no query or credentials |
| `key`       | an API key. Its role needs `catalog:read`, which the `viewer` role holds                                           |
| `target`    | optional, sent as `Threshold-Target`. Without it the server uses its default scope, where it has one               |

A wrong setting throws `invalid_setting` at once. The message names the setting and never holds its value.

### Read grants

With the client above:

```ts
await th.grants(); // every grant that the server has, sorted by key
await sso.definition(); // this grant, as the server has it
```

Each call asks the server anew, waits up to 30 seconds and does not retry. A redirect is not followed, so the key goes to `host` only. `grants` leaves out a grant that this version cannot read, such as one of a newer kind.

`definition` compares the server's grant with the one in the structure. A server that is newer than the structure is fine unless this grant is missing, has another type or value type, or lost an option. New grants, new options and other bounds do not fail.

### Errors

A failed call throws a `ThresholdError` with a `code`, the `requestId` on the server and the HTTP `status`, each of the last two `null` when there is none. A refusal of the server keeps the server's code, such as:

| Code              | When                                      |
| ----------------- | ----------------------------------------- |
| `unauthenticated` | the key is not a key of the server        |
| `forbidden`       | the role of the key has no `catalog:read` |
| `target_missing`  | the server needs a `target`               |
| `target_invalid`  | the `target` is not valid                 |

The codes of the client:

| Code                   | When                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `invalid_setting`      | `createThreshold` got a wrong `host`, `key` or `target`                                                                    |
| `unreachable`          | no full answer: the server could not be reached, took over 30 seconds, or broke off                                        |
| `invalid_response`     | the answer is not one of a Threshold server, such as an error page or a redirect                                           |
| `grant_missing`        | the server has no grant of this name                                                                                       |
| `grant_changed`        | the grant has another type or value type on the server, lost an option, or cannot be read                                  |
| `unknown_grant`        | the structure has no grant of this name, in plain JavaScript                                                               |
| `unknown_option`       | a condition names an option that the grant does not have, in plain JavaScript                                              |
| `empty_condition`      | an `any` or `all` is empty, in plain JavaScript                                                                            |
| `invalid_bound`        | a bound is not a finite number, or a range has its `min` above its `max`                                                   |
| `invalid_condition`    | a callback does not return what its builder built, in plain JavaScript, or returns what the builder of another grant built |
| `impossible_condition` | no value of the grant can meet a number condition                                                                          |

## Generate the structure

```sh
npx threshold generate
```

It reads the grants of the server and writes them to `src/threshold/structure.ts`, which the app imports:

```ts
import { createThreshold } from "@thresholdkit/node";

import { structure } from "./threshold/structure";

const th = createThreshold({ structure, host: "https://threshold.example.com", key: process.env.THRESHOLD_KEY ?? "" });
```

**Commit the file.** The app then type-checks without a server, and a change of the grants shows in review. Do not edit it: run the command again.

Where there are migration files, `generate` also writes what [types the pending ones](#types-of-pending-migrations). When the last one is removed, it writes those two files anew, with nothing pending, if it wrote the `catalog.ts` there.

The file is written only when its content changes, and a failure leaves the old one as it was. The command exits with `1` and prints one line with a code and, when a server answered, its request id. A key with the `viewer` role is enough for `generate`.

A grant that this version cannot read, such as one of a newer kind, fails the command with `unreadable_grant`, so that a structure never lacks a grant in silence: update the package.

### Config

`threshold.config.ts`, in the directory that the command runs in, is optional:

```ts
import { defineConfig } from "@thresholdkit/node/migration";

export default defineConfig({
  host: "https://threshold.example.com",
  key: process.env.THRESHOLD_KEY
});
```

| Setting         | What it is                                                                                                               | When the config leaves it out |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `host`          | as in [`createThreshold`](#settings)                                                                                     | `THRESHOLD_HOST`, required    |
| `key`           | as in [`createThreshold`](#settings)                                                                                     | `THRESHOLD_KEY`, required     |
| `target`        | as in [`createThreshold`](#settings)                                                                                     | `THRESHOLD_TARGET`, optional  |
| `structureFile` | where the structure is written, from the directory of the config; not named `catalog.ts`, which `generate` writes itself | `src/threshold/structure.ts`  |

Node.js loads the file and strips its types, so it takes only syntax that can be erased: no `enum`, `namespace` or parameter properties. The command reads no `.env` file, and has no flag for the host or the key, which would stay in the shell history.

Besides the codes of [the client](#errors) and the server, the command fails with:

| Code                 | When                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `missing_setting`    | neither the config nor the environment gives `host` or `key`                                                           |
| `invalid_config`     | the config cannot be loaded, or has an unknown setting or one of a wrong type, or a `structureFile` named `catalog.ts` |
| `invalid_name`       | a name for `migrate new` breaks [the name rule](#migration-files), or a file is misnamed                               |
| `missing_argument`   | a command did not get the argument that it takes                                                                       |
| `unreadable_grant`   | the server has a grant that this version cannot read, such as of a newer kind                                          |
| `file_not_generated` | `catalog.ts` or `tsconfig.json` beside the structure is there, and is not one of `generate`                            |
| `read_failed`        | a migration file, or a file to write over, cannot be read                                                              |
| `write_failed`       | a file cannot be written                                                                                               |
| `unknown_command`    | there is no such command                                                                                               |
| `unknown_option`     | there is no such option                                                                                                |
| `unknown_argument`   | a command got an argument that it does not take                                                                        |

[`migrate latest`](#apply-migrations) has more codes.

An error of the config is not printed, as it can quote the key: `node threshold.config.ts` shows it.

### From a test

`runThreshold` is the whole command as a function. It returns the exit code and leaves the arguments, the environment and the directory of the process alone. With an instance running:

```ts
import { runThreshold } from "@thresholdkit/node/testing";

const exitCode = await runThreshold({
  args: ["generate"],
  directory: process.cwd(),
  env: { THRESHOLD_HOST: "http://localhost:3000", THRESHOLD_KEY: process.env.THRESHOLD_KEY },
  write: ({ isError, line }) => (isError ? console.error : console.log)(line)
});
```

`env` fills what the config leaves out. A config that reads `process.env` itself still reads the environment of the process, and Node.js loads a config once in a process.

## Write a migration

The grants of a catalog change only through migrations: files that are applied in order and never edited afterwards. Each file exports one:

```ts
import { defineMigration, type EmptyCatalog, type MigrationRunner } from "@thresholdkit/node/migration";

export default defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t
    .step((t) => t.grants.create("sso", { type: "boolean", description: "Single sign-on" }))
    .step((t) => t.grants.create("history-days", { type: "number", valueType: "integer", min: 1, max: 365 }))
    .step((t) => t.grants.create("tier", { type: "enum", options: ["standard", "priority"] }))
    .step((t) => t.grants.create("models", { type: "enumSet", options: ["gpt", "claude"] }))
    .step((t) => t.grants.rename("history-days", "retention-days"))
);
```

`MigrationRunner` takes the catalog that the file starts from, and each step makes one change that the next step sees. In a project, [`generate`](#types-of-pending-migrations) gives each file its `Before<"...">`. By hand it is `EmptyCatalog` for the first file, and `CatalogAfter<typeof first>` for the one after `first`.

What does not compile:

- a key that the catalog already has, or one to rename that it does not have at that step
- a key or an option that is not written out, is one of several, or has other characters than letters, digits and `. _ : -`
- a setting that the type of the grant does not have, a number without `valueType`, and options that are empty or repeat
- a type or value type that is one of several, or a definition whose options or type differ by a choice made at runtime
- a step that branches into changes that lead to different catalogs, returns a change of an earlier step, or makes none

The server checks the rest when it applies the file, such as the length of a key and whether `min` is above `max`.

### Migration files

```sh
npx threshold migrate new add_sso
```

It writes `src/threshold/migrations/{timestamp}_add_sso.ts`, a migration without steps. It asks no server and needs no key; run [`generate`](#types-of-pending-migrations) to type it. The folder `migrations` is beside the [structure file](#config).

- The name is groups of ASCII letters and digits, with a single `_` or `-` between groups: `add_sso`, `add-sso` and `v2` are names, `add__sso`, `_add` and `add.sso` are not. With the timestamp, the file name is 255 characters at most.
- Files are applied in the order of their names, and the timestamp is the time in milliseconds. Every `.ts` file in the folder has to be named so: `invalid_name` names the others.
- A file is never written over: a second `migrate new` with the same name in the same millisecond fails with `write_failed`.
- Commit the files, and do not edit, rename or remove one that is applied. Its name and its checksum tell which files a catalog has. Line endings do not count.
- Node.js loads the files and strips their types, as with the [config](#config).

### What a migration can do

Renaming keeps the grant and changes only its key. The type of a grant cannot change. A file of 100 steps type-checks in well under a second, and one of 250 in a few seconds: split a longer one.

## Types of pending migrations

A migration that `migrate new` wrote starts from `Before<"its name">`:

```ts
import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "../catalog";

export default defineMigration((t: MigrationRunner<Before<"1795600000000_add_sso">>) =>
  t.step((t) => t.grants.create("sso", { type: "boolean" }))
);
```

`threshold generate` writes what that takes, beside the structure file:

| File            | What it holds                                                                         |
| --------------- | ------------------------------------------------------------------------------------- |
| `catalog.ts`    | what the server has applied, and `Before<Name>` for each file that it has not applied |
| `tsconfig.json` | the config that type-checks `catalog.ts` and the pending files                        |

```sh
npx threshold generate
npx tsc -p src/threshold
```

The first pending file starts from the applied catalog, and each later one from what the pending file before it leads to. An applied file has no `Before` and no longer type-checks. Run `generate` again after `migrate new` and `migrate latest`, and when files change under you, as after a pull: no other command writes these two.

A file is pending when the server has no applied migration of its name. Whether the files can be applied is for [`migrate latest`](#apply-migrations) to say, so a changed or a missing file does not stop `generate`. The structure is written first, and stays written when the typing fails. Where a migration was applied while `generate` ran, the typing fails with `head_mismatch`: run it again.

Add both to `.gitignore`, as they say what one server has applied:

```gitignore
src/threshold/catalog.ts
src/threshold/tsconfig.json
```

The app's own `tsconfig.json` has to leave them out too, where it includes `src`:

```json
{
  "exclude": ["src/threshold/catalog.ts", "src/threshold/migrations"]
}
```

Else the app checks the applied files, which fail once their `Before` is gone, and under `"module": "nodenext"` every migration fails, as the files import without an extension. A checkout without `catalog.ts` would fail too.

`generate` writes over these two files only when their first line says that it wrote them, and else fails with `file_not_generated`. Give the structure a folder of its own: with a `structureFile` at the root of the app, the `tsconfig.json` would be the app's.

## Apply migrations

```sh
npx threshold migrate latest --dry-run
npx threshold migrate latest
```

`migrate latest` sends the server the files that it has not applied, in the order of their names. The key needs `catalog:read` and `catalog:migrate`. It reads the same [config](#config) as `generate`, and writes no file.

Every pending file is loaded before anything is sent. `migrate latest` first has the server check all pending files in one request. The server confirms a hash of every step. Each file is then applied in a transaction of its own, and only if its steps are the ones confirmed. If the check fails, nothing is applied, and the line ends with `Nothing was applied.` A file can still fail afterwards, as when another run applies in between: those before it stay applied, and their `Applied` lines are printed. Afterwards, run [`generate`](#generate-the-structure) to update the structure.

The request of the check may hold 4 MiB. If the files are together too large for that, the line does not name a file: move the later files out of the folder, apply the rest, then put them back and run the command again.

`--dry-run` stops after the check, and changes nothing.

Nothing is sent unless the applied migrations are exactly the start of the files.

| Code                | When                                                |
| ------------------- | --------------------------------------------------- |
| `migration_missing` | an applied migration has no file, as after a rename |
| `checksum_mismatch` | a file was changed after it was applied             |
| `out_of_order`      | a pending file is named before the last applied one |
| `step_mismatch`     | what reached the server is not what it agreed to    |

A refusal of the server names the file and the step, and keeps the server's code, such as `forbidden`, `already_exists` or `in_progress`, which says that another run is applying. `invalid_migration` means that a file cannot be loaded.

After `step_mismatch`, nothing of the named file was applied: run the command again. It names a step that reached the server changed, and no step where the file or the catalog before it is not what the check saw. If it stays, upgrade the server and this package together: neither works with an older version of the other.

### When the outcome is unknown

A connection that breaks, an answer that does not end, a server error or `internal_error` do not say whether the server committed. The command then exits with `1` and prints a line that starts with `Outcome unknown (outcome_unknown):`, not `Failed`. Run it again: it reads from the server what is applied. It never retries by itself. A dry run changes nothing, so its failures are plain ones, also those of the check before a real run.

## Conditions

A condition is a question about one grant. You can build one today, but nothing evaluates it yet, and what it holds is not part of the API.

| Kind    | Builders                                                           | True when                                       |
| ------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| boolean | none: the reference itself is the condition                        |                                                 |
| number  | `is((q) => q.eq(n))`, `q.gt(n)`, `q.gte(n)`, `q.lt(n)`, `q.lte(n)` | the value compares so with `n`                  |
| number  | `is((q) => q.between({ min, max }))`                               | the value is from `min` to `max`, both included |
| number  | `is((q) => q.all(q.gte(a), q.lt(b), ...))`                         | the value meets all of them                     |
| number  | `is((q) => q.any(q.eq(a), q.eq(b), ...))`                          | the value meets at least one of them            |
| enum    | `is(a)`                                                            | the value is this one                           |
| enum    | `is((q) => q.any(a, b, ...))`                                      | the value is one of them                        |
| enumSet | `includes(a)`                                                      | the set has this one                            |
| enumSet | `includes((q) => q.all(a, b, ...))`                                | the set has all of them                         |
| enumSet | `includes((q) => q.any(a, b, ...))`                                | the set has at least one of them                |

`is` and `includes` take one argument. A callback builds the condition with the builder `q` and returns the result. The word that combines several, `any` or `all`, is always written.

- A number takes a callback only, and the comparison is always written: `is(30)` and `q.any(7, 30)` do not compile.
- An enum and a set also take one option without a callback. The builder of an enum has `any` only.
- In the builders of a number and of a set, `any` and `all` take each other's results, to any depth. Those of a set also take options.
- A grant takes only what its own builder built.

With the client above:

```ts
const models = th.grant("models");

const longHistory = th.grant("history-days").is((q) => q.gte(30));
const weekOrQuarter = th.grant("history-days").is((q) => q.any(q.lt(7), q.between({ min: 30, max: 90 })));
const both = models.includes((q) => q.all("gpt", "claude"));
const either = models.includes((q) => q.any("gpt", "claude"));
const pairOrOne = models.includes((q) => q.any(q.all("gpt", "claude"), "llama"));
```

Options are checked against the structure. An empty `any` or `all` does not compile, and neither does a list of unknown length, because it can be empty: write the items out, or type the list as `readonly [Item, ...Item[]]`. In plain JavaScript a wrong condition throws a `ThresholdError`, with one of the [codes](#errors).

Numbers are checked when the condition is built, in TypeScript too. A bound is a finite number, and the `min` of a range is not above its `max`; otherwise the call throws with the code `invalid_bound`. A condition that no value of the grant can meet throws with the code `impossible_condition`: with the structure above, `q.gte(400)`, `q.lt(1)` and `q.eq(1.5)` on `history-days`, and an `all` whose parts exclude each other, such as `q.all(q.lt(7), q.gt(30))`. Each comparison is checked, also one inside `any`. A condition that every value meets is allowed. Numbers that come from a request are checked the same way, so catch the error where they may be out of range. The bounds are those of the structure, so generate it again when they change on the server.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- TypeScript, for the checks of names and types.

## Development

```sh
vp test run --project node
```

The requests in `src/gen` are generated by [orval](https://orval.dev) from the API document of a running server, and are not edited by hand. After a change of the root API, start the server with `vp run dev`, and in another terminal run, from the root:

```sh
vp run gen:api
```

It generates the file and formats it.

`src/api/send.ts` sends each of them. `orval.config.ts` says which parts of the API are generated.

## Related packages

- [`@thresholdkit/migration-protocol`](https://github.com/thresholdkit/threshold/tree/main/packages/migration-protocol#readme): the catalog response that a structure mirrors
- [`@thresholdkit/server`](https://github.com/thresholdkit/threshold/tree/main/packages/server#readme): the HTTP app that the client reads

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
