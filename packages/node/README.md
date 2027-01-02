# @thresholdkit/node

The Node.js SDK for Threshold. A structure describes the grants of a catalog, and the client takes only the names in it: a wrong name does not compile.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/node.svg)](https://www.npmjs.com/package/@thresholdkit/node) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/node/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## What works, and what does not

`createThreshold` takes a structure, and `grant` returns a reference to one of its grants, with the grant's key and type.

Nothing else is built yet. The client sends no request and reads nothing from a server, a reference builds no conditions, and no command generates the structure: you write it by hand.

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
    models: { options: ["gpt", "claude"], type: "enumSet" },
    sso: { type: "boolean" }
  },
  version: 1
});

const th = createThreshold({ structure });

const sso = th.grant("sso"); // { key: "sso", type: "boolean" }
```

`th.grant("ssso")` does not compile. In plain JavaScript it throws a `ThresholdError` with the code `unknown_grant`.

`defineStructure` checks a structure where it is written, also in a module of its own, and keeps its names and types literal.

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
