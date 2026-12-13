# Threshold

**Plans and entitlements as code.**

Threshold decides what each of your customers can use: which features they get and how much of each they can consume. You define plans and limits in code, ship them from CI like any other change, and your app asks Threshold instead of hard-coding the rules.

No more `if (plan === "pro")` scattered through your codebase.

## Status

Pre-1.0. The codebase is being assembled in this repository, and the packages are not published yet. APIs will change until 1.0.

## Why Threshold

- **Your plans live in your repo.** Every change is a migration you review and merge. You always know what changed, when and why.
- **Mistakes break the build, not production.** Every migration is type-checked against your current plans before it runs.
- **All or nothing.** A migration either applies completely or not at all. Try it with a dry run first.
- **One plan, any customer.** Rules change what a plan gives based on who the customer is, so you don't need a new plan for every variation.
- **Every request is checked.** Nothing reaches the engine without passing authentication and permissions first.
- **Runs where you run.** One service on PostgreSQL, next to your app.

## Roadmap

The first packages land here soon: the engine, the `threshold` CLI and a TypeScript SDK where every migration is checked by the compiler before it ever touches your data.

## Repository layout

| Path        | Contents                                                                            |
| ----------- | ----------------------------------------------------------------------------------- |
| `apps/`     | Deployables that are not published: the server and console, documentation, examples |
| `packages/` | Libraries published to npm under `@thresholdkit/*`                                  |

## Development

Threshold uses [Vite+](https://viteplus.dev) (`vp`) for every command. Vite+ drives pnpm as the package manager, and the project uses Node.js 26.

```sh
vp install          # install dependencies
vp check --fix      # format, lint and type check
vp test             # run tests
```

## License

The server-side code (engine, gateway, server and console) is licensed under the [GNU Affero General Public License v3.0](LICENSE). Client packages that you embed in your own applications, such as the SDK, are MIT-licensed. [LICENSING.md](LICENSING.md) lists which packages use which license; every package also carries its own `LICENSE` file.
