# @thresholdkit/utilities

Small shared helpers for Threshold packages: result outputs, command names, a helper for unique values, a wrapper for listeners, nullable and union types, byte sizes, and time constants.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/utilities.svg)](https://www.npmjs.com/package/@thresholdkit/utilities) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/utilities/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/utilities
```

Most projects get this package as a dependency of other Threshold packages. Install it directly only if you need these helpers.

## Usage

Build success and failure results with `ok()` and `nook()`, then branch on `ok`:

```ts
import { nook, ok, type Nullable } from "@thresholdkit/utilities";

type Account = { id: string; tier: string };

const findAccount = ({ id }: { id: string }): Nullable<Account> =>
  [{ id: "acc_1", tier: "pro" }].find((account) => account.id === id) ?? null;

export const lookupTier = ({ id }: { id: string }) => {
  const account = findAccount({ id });

  if (account === null) {
    return nook({ code: "account_not_found" });
  }

  return ok({ tier: account.tier });
};

const result = lookupTier({ id: "acc_1" });

if (result.ok) {
  console.log(`tier: ${result.tier}`);
} else {
  console.log(`error: ${result.code}`);
}
```

## Exports

| Export                                           | What it does                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `ok()`, `ok(data)`                               | Builds a success result: `{ ok: true }`, plus the data if given                                          |
| `nook(data)`                                     | Builds a failure result: `{ ok: false }` plus the data                                                   |
| `createCommands(prefix, names)`                  | Command names with their prefix, `"<prefix>.<name>"`, each a literal type                                |
| `Commands`                                       | The type of what `createCommands` returns                                                                |
| `unique(values)`                                 | The values of any iterable, each once, in the order they first appear. Objects are compared by reference |
| `SuccessOutput`, `FailureOutput`                 | Types for the results that `ok` and `nook` return                                                        |
| `Nullable`, `UnionOf`                            | Types: `Nullable<Value>` is `Value \| null`; `UnionOf` is the union of a `const` object's values         |
| `KIB`, `MIB`                                     | Byte sizes: 1024 bytes and 1024 KiB in bytes                                                             |
| `MS_PER_SECOND`, `MINUTE`, `HOUR`, `DAY`, `WEEK` | Time constants in milliseconds                                                                           |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)
- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/utilities/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
