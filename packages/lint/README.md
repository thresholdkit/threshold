# @thresholdkit/lint

Oxlint plugin and shared configuration for Threshold projects: rules for Kysely queries, migrations, tests, `ts-pattern` matches, imports and ids. Install it as a dev dependency of the repository you lint.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/lint/next.svg)](https://www.npmjs.com/package/@thresholdkit/lint) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/lint/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install --save-dev @thresholdkit/lint@next
```

Prereleases are published on the `next` npm tag, so the `@next` suffix is required.

## Usage

Register the plugin and rules in `vite.config.ts`. The example uses `vite-plus`, which runs Oxlint:

```ts
import {
  thresholdLintOverrides,
  thresholdLintPlugin,
  thresholdLintPlugins,
  thresholdLintRules
} from "@thresholdkit/lint/config";
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    jsPlugins: [thresholdLintPlugin],
    options: { typeAware: true, typeCheck: true },
    overrides: thresholdLintOverrides,
    plugins: thresholdLintPlugins,
    rules: thresholdLintRules
  }
});
```

## Exports

| Export                                                                                                   | What it does                                                                                    |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `@thresholdkit/lint` (default export)                                                                    | The Oxlint JS plugin with its rules; `thresholdLintPlugin` registers it as `threshold`          |
| `thresholdLintPlugin`, `thresholdLintPlugins`                                                            | The JS plugin entry and the built-in Oxlint plugins that the rules need                         |
| `thresholdLintRules`                                                                                     | Rule settings for the Threshold rules and the ESLint and TypeScript rules they use              |
| `thresholdLintOverrides`, `engineOverrides`, `postgresOverrides`                                         | Per-path overrides for the engine and postgres package directories                              |
| `createBoundariesRule`, `createBoundariesPolicies`, `createBoundariesElements`, `boundariesLintSettings` | Helpers for `eslint-plugin-boundaries` settings and import policies for a `packages/*` monorepo |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- The configuration uses `vite-plus`, and the rule settings expect the built-in Oxlint plugins listed in `thresholdLintPlugins`.

## Related packages

- [`@thresholdkit/tsconfig`](https://www.npmjs.com/package/@thresholdkit/tsconfig)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/lint/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
