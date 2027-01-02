# @thresholdkit/domain

Shared constants and types for Threshold: catalog path kinds, catalog op names, apply message types and error codes.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/domain.svg)](https://www.npmjs.com/package/@thresholdkit/domain) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/domain/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/domain
```

This package mostly serves other Threshold packages. Most projects get it as a dependency of `@thresholdkit/engine` and `@thresholdkit/migration-protocol`; install it directly only if you need these values.

## Usage

Sort migration names with the shared comparator, and use the typed error codes:

```ts
import { applyErrorCodes, compareMigrationNames, MAX_KEY_LENGTH, type ApplyErrorCode } from "@thresholdkit/domain";

const code: ApplyErrorCode = applyErrorCodes.headMismatch;

console.log(
  [{ name: "2026_add_seat_limit" }, { name: "2026_add_api_limit" }]
    .toSorted(compareMigrationNames)
    .map(({ name }) => name)
);
console.log(code, MAX_KEY_LENGTH);
```

## Exports

| Export                                                                                                       | What it does                                                                                       |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `pathSegmentKinds`, `opDefinitions`, `opNames`                                                               | Catalog path segment kinds, the definitions that have ops, and their op names                      |
| `applyMessageTypes`, `doneStatuses`                                                                          | Message types and done statuses of an apply stream                                                 |
| `applyErrorCodes`, `ApplyErrorCode`                                                                          | Error codes that an apply can report                                                               |
| `grantTypes`, `GrantType`, `numberValueTypes`, `NumberValueType`                                             | Kinds of a grant, and the value types of a number grant                                            |
| `GRANT_KEY_*`, `GRANT_OPTION_*`, `GRANT_NAME_PATTERN`, `GRANT_DESCRIPTION_MAX_LENGTH`, `GRANT_DECIMAL_SCALE` | Limits of a grant: its key, options, description and decimal places                                |
| `catalogIssueCodes`, `CatalogIssueCode`, `boundsProblems`, `BoundsProblem`                                   | Codes of the issues of a refused operation, and the reasons of refused bounds                      |
| `compareMigrationNames`                                                                                      | Sort comparator for migration names; compares by code unit, so the order does not depend on locale |
| `MIN_KEY_LENGTH`, `MAX_KEY_LENGTH`, `MAX_MIGRATION_NAME_LENGTH`, `MIN_OP_ID`                                 | Limits for keys, migration names and op ids                                                        |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/migration-protocol`](https://www.npmjs.com/package/@thresholdkit/migration-protocol)
- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/utilities`](https://www.npmjs.com/package/@thresholdkit/utilities)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/domain/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
