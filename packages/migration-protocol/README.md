# @thresholdkit/migration-protocol

Zod schemas and TypeScript types for the Threshold migration apply protocol: apply requests, the messages a stream sends back, and catalog and ledger responses.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/migration-protocol.svg)](https://www.npmjs.com/package/@thresholdkit/migration-protocol) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/migration-protocol/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/migration-protocol
```

## Usage

Validate an apply request before it is sent or processed:

```ts
import { applyRequestSchema, type ApplyRequest } from "@thresholdkit/migration-protocol";

const request: ApplyRequest = {
  dryRun: true,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "a".repeat(64),
      migration: "2026_add_history_days",
      ops: [
        {
          id: 1,
          op: {
            definition: "grant",
            key: "history-days",
            op: "create",
            spec: { max: 90, type: "number", valueType: "integer" }
          },
          path: "grant:history-days"
        }
      ]
    }
  ]
};

const parsed = applyRequestSchema.safeParse(request);

if (parsed.success) {
  console.log(`valid request with ${parsed.data.files.length} file(s)`);
} else {
  console.log(parsed.error.issues);
}
```

## Exports

| Export                                                                      | What it does                                                                                                            |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `applyRequestSchema`, `ApplyRequest`                                        | Schema and type for an apply request, either a dry run or a real apply                                                  |
| `applyMessageSchema`, `ApplyMessage`                                        | Schema and type for the messages of an apply stream: ready, result, error and done                                      |
| `opSchema`, `Op`                                                            | Schema and type for one migration op, discriminated by `definition`, then `op`. Today a grant can be created or renamed |
| `grantSpecSchema`, `GrantSpec`                                              | Schema and type for what a grant is created with, discriminated by `type`                                               |
| `normalizeGrant`                                                            | Turns a `GrantSpec` into the `CatalogGrant` that a catalog read answers                                                 |
| `catalogGrantSchema`, `CatalogGrant`                                        | Schema and type for one grant of a catalog, discriminated by `type`                                                     |
| `catalogResponseSchema`, `CatalogResponse`                                  | Schema and type for a catalog read response                                                                             |
| `ledgerResponseSchema`, `LedgerResponse`                                    | Schema and type for a ledger response                                                                                   |
| `keySchema`, `checksumSchema`, `opIdSchema`, `issueSchema`, `ProtocolIssue` | Shared field schemas and the issue shape                                                                                |

The schemas check the shape of a request. The engine checks the contents of an operation, such as the characters of a key, and refuses it in the apply stream with issue codes.

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Zod 4 is a dependency and is installed with this package.

## Related packages

- [`@thresholdkit/domain`](https://www.npmjs.com/package/@thresholdkit/domain)
- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/migration-protocol/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
