# @thresholdkit/node

The Node.js SDK for Threshold. A structure describes the grants of a catalog, and the client takes only the names in it: a wrong name does not compile.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/node.svg)](https://www.npmjs.com/package/@thresholdkit/node) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## What works, and what does not

`createThreshold` takes a structure, and `grant` returns a reference to one of its grants, with the grant's key and type. A reference builds the [conditions](#conditions) that its kind allows.

Nothing else is built yet. **Nothing evaluates a condition**, the client sends no request and reads nothing from a server, and no command generates the structure: you write it by hand.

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

const th = createThreshold({ structure });

const sso = th.grant("sso"); // { key: "sso", type: "boolean" }
```

`th.grant("ssso")` does not compile. In plain JavaScript it throws a `ThresholdError` with the code `unknown_grant`.

`defineStructure` checks a structure where it is written, also in a module of its own, and keeps its names and types literal.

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

Options are checked against the structure. An empty `any` or `all` does not compile, and neither does a list of unknown length, because it can be empty: write the items out, or type the list as `readonly [Item, ...Item[]]`. In plain JavaScript a wrong condition throws a `ThresholdError` with the code `empty_condition`, `unknown_option` or `invalid_condition`.

Numbers are checked when the condition is built, in TypeScript too. A bound is a finite number, and the `min` of a range is not above its `max`; otherwise the call throws with the code `invalid_bound`. A condition that no value of the grant can meet throws with the code `impossible_condition`: with the structure above, `q.gte(400)`, `q.lt(1)` and `q.eq(1.5)` on `history-days`, and an `all` whose parts exclude each other, such as `q.all(q.lt(7), q.gt(30))`. Each comparison is checked, also one inside `any`. A condition that every value meets is allowed. Numbers that come from a request are checked the same way, so catch the error where they may be out of range.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- TypeScript, for the checks of names and types.

## Development

```sh
vp test run --project node
```

## Related packages

- [`@thresholdkit/migration-protocol`](https://github.com/thresholdkit/threshold/tree/main/packages/migration-protocol#readme): the catalog response that a structure mirrors

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
