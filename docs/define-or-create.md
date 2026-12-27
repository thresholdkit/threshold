# `define*` or `create*`

Which types need a `define*` function, and how to name a function that builds something. `define*` is the default.

| Prefix    | The function                                  | Examples                                        |
| --------- | --------------------------------------------- | ----------------------------------------------- |
| `define*` | puts parts together, or declares one part     | `defineEngine`, `defineTenancy`, `defineAction` |
| `create*` | brings something new into existence each call | `createKey`, `createPool`, `createThreshold`    |

## How to choose

Ask what a second call with the same arguments gives you.

- **The same thing again:** use `define*`. Two calls of `defineTenancy` describe one tenancy.
- **Another one, and the difference matters:** use `create*`. Two calls of `createKey` give two keys, and two calls of `createPool` open two sets of connections.

`create*` fits when the result is one of these:

- a secret or an id, such as an API key
- a resource that someone has to close, such as a connection pool
- a holder of its own state, such as a queue
- rows in the database
- a fixture or a double in a test
- a builder that hands out its routes, such as `createRouter`

Everything else that builds from parts is `define*`.

## What does not decide it

- **Public or internal.** A part that only its own package uses is `define*` too.
- **Live arguments.** `defineEngine` takes storage that holds a connection pool. It puts the pool to use and does not open it, so it stays `define*`.
- **State deep inside.** Name the function after what the caller gets, not after what one of its parts keeps.

## A type that is written by hand

A type whose values an app or another package writes by hand has a `define*` function, added in the same PR as the type, such as `defineRoutedAction` for `RoutedAction`. An object with `satisfies` or an annotation is not enough: the function checks it where it is written and keeps its exact type. READMEs and doc examples use the function.

No function is needed for options passed straight to a function, internal lookup tables such as `Record` maps, types that only our code produces, or types of a library.

## Files

A file named after its function changes its name with it: `defineEngine` is in `defineEngine.ts`.

## Older names

Some names are older than this rule, such as `createTenantStorage` and `createDispatcher`. Do not copy them. Rename a published function in a PR of its own, because every app that uses it has to change.
