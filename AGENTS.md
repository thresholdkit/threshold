# AGENTS.md

Where to go, and the basic commands.

| Read                                                   | When                                                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| [docs/public-repository.md](docs/public-repository.md) | Required before any commit, push or pull request                      |
| [docs/contributing.md](docs/contributing.md)           | Required before any change                                            |
| [docs/structure.md](docs/structure.md)                 | Before adding or moving a file                                        |
| [docs/typescript.md](docs/typescript.md)               | Required before writing TypeScript                                    |
| [docs/define-or-create.md](docs/define-or-create.md)   | Before naming a function that builds something                        |
| [docs/names-in-code.md](docs/names-in-code.md)         | Before naming an action, permission, scope kind, schema or error code |
| [docs/backend.md](docs/backend.md)                     | Before server-side work                                               |
| [docs/database.md](docs/database.md)                   | Required before touching queries, schema or migrations                |
| [docs/testing.md](docs/testing.md)                     | Required before adding, moving or deleting a test                     |
| [docs/readmes.md](docs/readmes.md)                     | Required when you add or change a package, app or README              |
| [docs/frontend.md](docs/frontend.md)                   | Before frontend work                                                  |
| [docs/vite-plus.md](docs/vite-plus.md)                 | When you need more of `vp`                                            |
| Each package's `README.md`                             | When you use or change that package                                   |

## Commands

```sh
vp install               # install dependencies
vp check --fix           # format, lint and type check
vp test                  # unit and type tests
vp run test:integration  # integration tests; setup in the README
vp run test:benchmark    # how long things take; see docs/testing.md
vp run knip              # unused files, exports and dependencies
vp run check:all         # check, tests and Knip together
vp run gen:db            # regenerate database types
vp run gen:api           # regenerate the requests of packages/node, with `vp run dev` running
```

Setup for these is in the [development guide](docs/development.md).
