# Vite+ (`vp`)

One CLI for runtime, package management and tooling. Docs: `node_modules/vite-plus/docs` or <https://viteplus.dev/guide/>. Everyday commands are in the [development guide](development.md).

- `vp <name>` runs a built-in command; `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot override built-ins, so check both files first.
- Run TS and JS files with `vpx <file>` (enums, decorators, JSX, tsconfig `paths`). Do not add `tsx` or `ts-node`. `vpx --watch <file>` reruns on change; `vp node <file>` is plain Node.js.
- `vp toolchain [tool]` shows tool versions; `vp why <package>` shows the dependency graph.
- `vp help` and `vp <command> --help` list commands.
- Run `vp install` after pulling.
- If setup or runtime behaves oddly, run `vp env doctor` and include its output when asking for help.
