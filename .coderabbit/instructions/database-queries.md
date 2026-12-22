---
id: database-queries
paths:
  - "**/database/**/*.ts"
---

Review against `docs/database.md`.

Report any `sql` or `sql.raw` that interpolates a runtime value, in any file, as important: it is an injection risk.

Flag a migration file written by hand.

Flag `.map`, `.filter` or `.reduce` over query rows that the query could do: see `docs/database.md`.
