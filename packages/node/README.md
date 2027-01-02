# @thresholdkit/node

The Node.js SDK for Threshold. A structure describes the grants of a catalog, and the client takes only the names in it: a wrong name does not compile. The client reads the grants from a Threshold server.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/node.svg)](https://www.npmjs.com/package/@thresholdkit/node) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## What works, and what does not

`createThreshold` takes a structure, the host of a server and an API key. `grant` returns a reference to one grant of the structure, which builds the [conditions](#conditions) that its kind allows. `grants` and `definition` [read the server](#read-grants).

Not built yet: **nothing evaluates a condition**, and no command generates the structure, so you write it by hand.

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

`defineStructure` checks a structure where it is written, also in a module of its own, and keeps its names and types literal.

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

## Related packages

- [`@thresholdkit/migration-protocol`](https://github.com/thresholdkit/threshold/tree/main/packages/migration-protocol#readme): the catalog response that a structure mirrors
- [`@thresholdkit/server`](https://github.com/thresholdkit/threshold/tree/main/packages/server#readme): the HTTP app that the client reads

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
