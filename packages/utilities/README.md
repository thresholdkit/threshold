# @thresholdkit/utilities

Small shared helpers for Threshold packages: result outputs, nullable and union types, and time constants.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/utilities/next.svg)](https://www.npmjs.com/package/@thresholdkit/utilities) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/utilities/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/utilities@next
```

Most projects get this package as a dependency of other Threshold packages. Install it directly only if you need these helpers.

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Build success and failure results with `ok()` and `nook()`, then branch on `ok`:

```ts
import { nook, ok, type Nullable } from "@thresholdkit/utilities";

type Account = { id: string; tier: string };

const accounts: readonly Account[] = [{ id: "acc_1", tier: "pro" }];

const findAccount = ({ id }: { id: string }): Nullable<Account> =>
  accounts.find((account) => account.id === id) ?? null;

export const lookupTier = ({ id }: { id: string }) => {
  const account = findAccount({ id });

  if (account === null) {
    return nook({ code: "accountNotFound" });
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

| Export                                           | What it does                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `ok()`, `ok(data)`                               | Builds a success result: `{ ok: true }`, plus the data if given                                  |
| `nook(data)`                                     | Builds a failure result: `{ ok: false }` plus the data                                           |
| `SuccessOutput`, `FailureOutput`                 | Types for the results that `ok` and `nook` return                                                |
| `Nullable`, `UnionOf`                            | Types: `Nullable<Value>` is `Value \| null`; `UnionOf` is the union of a `const` object's values |
| `MS_PER_SECOND`, `MINUTE`, `HOUR`, `DAY`, `WEEK` | Time constants in milliseconds                                                                   |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.

## Related packages

- [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)
- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/utilities/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
