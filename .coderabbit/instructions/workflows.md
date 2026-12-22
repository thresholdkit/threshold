---
id: workflows
paths:
  - ".github/workflows/**"
---

Flag:

- `pnpm` invoked directly in a step. Use `vp`.
- `permissions:` wider than the job needs, a secret printed to logs, or a step that publishes to npm or creates a `v*` tag outside the reviewed release workflow.
- A trigger change that makes a publishing or release job run on a new event.
