---
id: typescript-style
paths:
  - "**/*.ts"
exclude:
  - "**/fixtures/**"
---

Review against `docs/typescript.md` and `docs/structure.md`.

Do not comment on what `vp check` already reports: formatting, quotes, semicolons, import order, relative import extensions, magic numbers, nested ternaries, `continue`, `void`. Raise one only when a disable comment hides a real problem.

Do not ask for a comment on every export, or tests for type-only files.

Flag:

- A `switch`, match or keyed map that does not cover every union member (non-exhaustive `switch`, `Partial<Record<...>>`): see `docs/typescript.md`.
- `T | null` where `Nullable<T>` applies: see `docs/typescript.md`.
- A function we own with two or more positional parameters: see `docs/typescript.md`.
