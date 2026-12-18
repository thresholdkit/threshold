# @thresholdkit/tsconfig

Shared TypeScript compiler options for Threshold packages: a strict base preset and a library preset that emits declarations.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/tsconfig/next.svg)](https://www.npmjs.com/package/@thresholdkit/tsconfig) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/tsconfig/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install --save-dev @thresholdkit/tsconfig@next
```

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Extend the library preset in a package's `tsconfig.json`:

```json
{
  "extends": "@thresholdkit/tsconfig/library.json",
  "compilerOptions": {
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

## Exports

| Export                                | What it does                                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `@thresholdkit/tsconfig/base.json`    | Strict options: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, bundler module resolution and `noEmit` |
| `@thresholdkit/tsconfig/library.json` | Extends `base.json` and emits declarations only (`emitDeclarationOnly`)                                              |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- The presets are JSON files. Install TypeScript and `@types/node` as well: the presets set `types` to `node`.

## Related packages

- [`@thresholdkit/lint`](https://www.npmjs.com/package/@thresholdkit/lint)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/tsconfig/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
