# @thresholdkit/lint

Oxlint plugin and shared configuration for Threshold projects: rules for Kysely queries (among them camelCase names for selected columns and no written-out schema names), migrations, tests, `ts-pattern` matches, `switch` statements (`prefer-match-over-switch`), `Nullable<T>` instead of `T | null` (`prefer-nullable`), `Readonly<{ ... }>` and `ReadonlyList<Item>` instead of `readonly` on each field (`prefer-readonly-utility`), chains of early returns or throws that tell the members of a constant object or of a union apart (`prefer-match-over-compound-ifs`), imports and ids. Install it as a dev dependency of the repository you lint.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/lint.svg)](https://www.npmjs.com/package/@thresholdkit/lint) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/lint/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install --save-dev @thresholdkit/lint
```

## Usage

Register the plugin and rules in `vite.config.ts`. The example uses `vite-plus`, which runs Oxlint:

```ts
import { lintOverrides, lintPlugin, lintPlugins, lintRules } from "@thresholdkit/lint/config";
import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    jsPlugins: [lintPlugin],
    options: { typeAware: true, typeCheck: true },
    overrides: lintOverrides,
    plugins: lintPlugins,
    rules: lintRules
  }
});
```

## Exports

| Export                                                                                                   | What it does                                                                                    |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `@thresholdkit/lint` (default export)                                                                    | The Oxlint JS plugin with its rules; `lintPlugin` registers it as `threshold`                   |
| `lintPlugin`, `lintPlugins`                                                                              | The JS plugin entry and the built-in Oxlint plugins that the rules need                         |
| `lintRules`                                                                                              | Rule settings for the Threshold rules and the ESLint and TypeScript rules they use              |
| `lintOverrides`, `engineOverrides`, `postgresOverrides`, `storageOverrides`                              | Per-path overrides for the engine, postgres and gateway package directories                     |
| `createBoundariesRule`, `createBoundariesPolicies`, `createBoundariesElements`, `boundariesLintSettings` | Helpers for `eslint-plugin-boundaries` settings and import policies for a `packages/*` monorepo |

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- The configuration uses `vite-plus`, and the rule settings expect the built-in Oxlint plugins listed in `lintPlugins`.

## Related packages

- [`@thresholdkit/tsconfig`](https://www.npmjs.com/package/@thresholdkit/tsconfig)

## License

MIT. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/lint/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
