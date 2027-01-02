# TypeScript

How code in this repository is written. Layout is in [structure.md](structure.md).

## TypeScript

- `type` over `interface`, unless declaration merging is needed.
- Avoid `any`, `unknown` and `as` unless necessary. Prefer `satisfies` for a constant against a type, and utility types.
- Prefer `const`, `===`/`!==` and `?.`/`??`.
- Never use the `void` keyword before function calls.
- `Nullable<T>` from `@thresholdkit/utilities`, not `T | null`. The lint rule `prefer-nullable` reports it.
- Before adding a type or util, check the utilities package and reuse. Promote to it only with a second real consumer.
- Fixed value sets are named `as const` objects or arrays, with unions via `UnionOf<typeof values>`.
- Do not annotate `void` or `undefined` only returns.
- Generic names are descriptive (`ItemRef`, not `T`).

## Exhaustive types

The compiler proves coverage, not a reviewer.

- An if-chain or `match` over a union, enum or `as const` value set covers every member. No `else` or `otherwise` that silently absorbs a new member: use `match(...).exhaustive()` or a `never` check.
- A ternary after early returns whose test compares a member of a constant object (`return policy === policies.onStart ? a : b`) has a branch that silently takes every other member: match the object of the values with `.exhaustive()`. The lint rule `prefer-match-over-compound-ifs` reports it, and also reports early returns on members of a constant object that end in a plain `return` taking the rest. An early `throw` counts as an early `return`. It also reports two or more `if`s of one block that ask for keys of the same value (`"options" in found`): match its discriminant instead.
- No `switch`: use `match(...).exhaustive()`, or a Record lookup when each case is a fixed value. The lint rule `prefer-match-over-switch` reports it.
- A map keyed by a union that needs every key is `Record<Union, Value>`, not `Partial<Record<...>>` or an index signature.
- A known, fixed key set is never `Record<string, ...>`.
- No `??`, `||` or default value that fills in a missing member of a value set that should be total.
- A type guard, `satisfies` check or parameter type accepts no wider a set than the values it handles.
- A catch does not treat every error alike when the error kinds are known.
- A `default` branch for an open set, such as external input, is fine when the code says why.

## General code

- SOLID, DRY, KISS, YAGNI; single responsibility; composition over inheritance; fail fast.
- Descriptive names, small focused functions.
- A function that puts parts together is `define*`. `create*` is for making something new, such as a key or a pool. A type that apps write by hand has a `define*` function. See [define-or-create.md](define-or-create.md).
- `async`/`await`, `Promise.all` for concurrency. Prefer immutability, destructuring, template literals and arrow functions; avoid classes.
- No nested ternaries. Early returns, easiest first.
- No hard-coded values or magic numbers; use constants. Names such as actions and permissions follow [names-in-code.md](names-in-code.md).
- camelCase file names.
- Functions with 2+ params take one destructured object; a second param is only for config or options. Exempt: signatures forced by a framework, library or idiom.
- Validate inputs with Zod. Use try/catch for sync errors, with proper error types and messages.
- Return expected failures as `FailureOutput` with `nook()`, success as `SuccessOutput` with `ok()`, rather than throwing.
- Build results with `ok()` and `nook()`, never `{ ok: true } as const`. No hand-rolled `{ ok: true }` or `{ ok: false }` union shapes.
- Use Zod `refine` or `superRefine` only for a genuinely custom check, never where unions, literals, tuples, enums or the schema shape can express it.

## Imports and exports

- A published package exports everything from `src/index.ts`, the only allowed barrel. A separate export path is only for a big, scoped feature.
- Inside a package, import from the defining module by the shortest path; use `@/` when it would need 3+ `../`.
- External imports first, then internal.
- Relative imports of JS and TS files carry no file extension. JSON imports may keep `.json`.

## Comments

Optional. Write one only for what the code cannot say: a non-obvious why, a constraint, a library quirk, units or a trap. Do not restate names or code, do not narrate, say it once, and update it with the code. Never point a comment to a design document or spec: state the reason in the comment.
