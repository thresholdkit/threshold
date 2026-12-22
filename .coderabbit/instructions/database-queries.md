---
id: database-queries
paths:
  - "**/database/**/*.ts"
---

Let PostgreSQL do the work. Flag:

- Raw SQL (the `sql` tag or `sql.raw`) outside `expressions/` folders and `database/migrations/`. Prefer the Kysely builder or a typed expression helper wherever the builder can express the query.
- Any `sql` or `sql.raw` that interpolates a runtime value, in any file. Always report it as important: it is an injection risk.
- JavaScript `.map`, `.filter` or `.reduce` over query rows that a WHERE, JOIN, GROUP BY or JSON aggregate could do in the query.
- A text or text[] column that holds a fixed set of values. Expect a lookup table with a foreign key; a Postgres enum cannot take a new value in the migration that adds it.
- A rule enforced only in code when a constraint, foreign key, unique index or default could guarantee it.

Migrations come from `vp dlx kysely-ctl migrate:make`. Flag a migration file written by hand, unless the PR explains why.
