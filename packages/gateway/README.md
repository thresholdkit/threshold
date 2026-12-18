# @thresholdkit/gateway

Threshold gateway: declares a tenancy, meaning the tenant schema and how tenants bind to storage. Install it in the service that defines the tenancy.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/gateway/next.svg)](https://www.npmjs.com/package/@thresholdkit/gateway) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/gateway@next
```

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Declare a deployment without tenants. A tenancy with tenants also needs a `binding` and a `scoping`, which come from `@thresholdkit/postgres`:

```ts
import { defineTenancy } from "@thresholdkit/gateway";
import { z } from "zod";

// A deployment without tenants: the schema is z.null(), so no binding or scoping is passed.
export const tenancy = defineTenancy({ schema: z.null() });

console.log(`scoping is null: ${tenancy.scoping === null}`);
```

## Exports

| Export                      | What it does                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| `defineTenancy({ schema })` | Declares a tenancy. With `z.null()` it takes no binding or scoping; any other schema needs both |
| `Tenancy`                   | Type of the declared tenancy: `schema`, `binding` and `scoping`                                 |
| `TenantRefOf`               | Type of the tenant value that a definition's schema accepts                                     |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Zod 4 is a dependency and is installed with this package.

## Related packages

- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
