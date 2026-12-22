---
id: typescript-style
paths:
  - "**/*.ts"
exclude:
  - "**/fixtures/**"
---

Do not comment on what `vp check` already reports: formatting, quotes, semicolons, import order, relative import extensions, magic numbers, nested ternaries, `continue`, `void`. Raise one only when a disable comment hides a real problem.

Flag:

- A function we own with two or more positional parameters. Expect one destructured object; a second parameter is allowed only for options. Skip signatures forced by a framework, library callback or interface.
- `any`, `unknown`, or `as` used to silence a type error. Prefer `satisfies` for a constant against a type.
- `T | null` where `Nullable<T>` from the utilities package applies.
- `interface` where `type` works, unless declaration merging is needed.
- One-letter generic names where a descriptive name fits (`ItemRef`, not `T`).
- Folders named by kind (`utils/`, `helpers/`, `types/`), or files outside topic folders in `src/`. Only `src/index.ts` sits directly in `src/`.
- Comments that restate the code, narrate the change, or point to a plan, PRD or spec. A comment must state a non-obvious reason.

Exhaustive types come first. Make the compiler prove coverage, not a reviewer. Flag:

- A `switch`, if-chain or `match` over a union, enum or `as const` value set that does not cover every member, or that ends in `default` or `else` and would silently absorb a new member. Expect a `never` check or `match(...).exhaustive()`.
- A map keyed by a union written as `Partial<Record<...>>` or with an index signature, when every key must have a value. Expect `Record<Union, Value>`.
- `Record<string, ...>` or an index signature where the key set is known and fixed. Expect the union or the `as const` object.
- A `??`, `||` or default value that fills in a missing member of a value set that should be total.
- A type guard, `satisfies` check or parameter type that accepts a wider set than the values it handles.
- A catch that treats every error alike when the set of error kinds is known.

Do not flag a `default` branch that handles an open set, such as external input, when the code says why.

Read `docs/structure.md` before judging layout. Do not ask for a comment on every export, or tests for type-only files.
