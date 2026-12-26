# Database

Read this before database work.

## Never

- Never put a runtime value into SQL text (`sql` or `sql.raw`).
- Never write a migration by hand. Create it with the command under Migrations.
- Never write data or schema through a tool meant for read-only inspection.

## Queries and schema

- Let PostgreSQL do the work. Filtering, joining, aggregating, null handling, composed values and nested shapes belong in the query, not in a `.map()` or a helper over its rows.
- What a constraint, foreign key, unique index, default or the database clock can guarantee is not left to code alone.
- Stay in code for business logic that needs no database, for input validation at the edge, or when the SQL would be harder to read than the code it replaces.
- A fixed set of values is not stored as `text` or `text[]`: use a lookup table with a foreign key. A PostgreSQL enum cannot take a new value in the migration that adds it.
- Use Kysely, with transactions for multi-step operations, parameterized queries and connection pooling.
- No raw SQL for what Kysely builders can express.

## Shape results in the query

A reader returns its rows as they are. If code after `.execute()` renames, unwraps, joins text or replaces nulls, move that step into the query.

- Alias every column that TypeScript reads to camelCase, in `select` and in `returning`; lint checks this.
- When a query only yields a list of values, let PostgreSQL collect it: `arrayAgg` from `@thresholdkit/postgres` answers `[]` for no rows. Where the order matters or the list is correlated, use `array(subquery)`.
- Match a column against a list with `anyOf(list)`: it is one array parameter, so any number of values fits.
- `returning` and row locks take no aggregate beside them, so put the write or the locking select in a CTE and collect from that.
- The driver parses a very long `uuid` array a few milliseconds slower than rows: about 11 ms against 4 ms for 10,000 ids.

```ts
const { boardIds } = await db
  .with("moved", (qb) =>
    qb.updateTable("boards").set({ workspace_id: to }).where("workspace_id", "=", from).returning("id")
  )
  .selectFrom("moved")
  .select((eb) => arrayAgg(eb.ref("id")).as("boardIds"))
  .executeTakeFirstOrThrow();
```

| Instead of this in code                                     | Use in the query                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------- |
| `rows.map(({ permission }) => permission)` on a nested list | `array(subquery)`: a plain list, `[]` when empty                     |
| Building an object, or leaving a field out when it is null  | `jsonBuildObject(...)`, wrapped in `jsonStripNulls(...)`             |
| Nested lists or objects from a second query                 | `jsonArrayFrom(...)`, `jsonObjectFrom(...)`                          |
| `` `key:${row.id}` ``                                       | `eb(eb.val("key:"), "\|\|", eb.cast("id", "text"))`                  |
| `row.name ?? fallback`                                      | `eb.fn.coalesce(...)`                                                |
| Comparing with `new Date()`                                 | `now` from the package's column helpers, so replicas share one clock |

- Reuse the package's `expressions/` helpers and `eb.fn` calls first. If a function is missing, add a small typed helper there, and cover it through the business behaviour that runs the query in an integration test. Never test its compiled SQL; type tests and the integration test that runs the migration cover the rest.
- `concat($1, id)` fails with `could not determine data type of parameter $1`: PostgreSQL cannot infer the type of a bare parameter there. Use `||`, or cast the parameter.
- A `$castTo` is a claim the compiler cannot check. Keep it on one column and say in a comment what guarantees it, for example a check constraint. When the claim rests on database behaviour that a mock cannot show, cover it with one narrow integration test.
- A missing row stays in code: `row?.subject ?? null` is fine.

Before using raw SQL, or accepting that Kysely cannot express something, check in this order: official docs, the installed package's types and source, patterns in this repository, then Kysely issues and pull requests if still unsure.

## Gateway tables: named rows

The gateway tables have row level security, so a server's login sees only the rows that a query names with `gatewayRows` (`packages/gateway/src/database/gatewayRows.ts`).

- A new table in the `gateway` schema gets an entry in `gatewayRows`, with an empty list when no server reads it, and a migration that protects it. A start refuses the database otherwise.
- A new query names the rows it reads or writes, of every table it touches: `readNamed`, `withNamed` or `nameFound`. Never name a row by an id from the request when that would open another scope's row.
- Never run two named calls at once in one transaction: each replaces the names of the one before.
- A migration writes its policies out, not from `gatewayRows`, which changes later.
- Test with `createItWithServer`: fixtures through the owner, the code under test through the server's login. With the owner's login no policy applies, so such a test shows nothing.

## Migrations

From `packages/engine` or `packages/gateway`:

```sh
vp exec kysely migrate:make -c kysely.config.ts <name>
```

Then register the file in the package's track (`engineTrack.ts` or `gatewayTrack.ts`) and run `vp run gen:db` from the root. It regenerates `engineDb.ts` and `gatewayDb.ts`; CI fails if they are stale.

- Use meaningful names and idempotent, reversible `up` and `down`.
- Each track has one folder and one PostgreSQL schema. Ledgers are in the `threshold_migrations` schema, one table per track.
- A schema name comes from its constant: `ENGINE_SCHEMA`, `GATEWAY_SCHEMA` or `LEDGER_SCHEMA`. Lint refuses a written-out name, also in migrations and tests.
- Tracks never reference each other: no foreign key or join crosses a schema. Hold another schema's rows as plain ids.
- A track with tenancy `scoped` (`engine`) can be rewritten per tenant by an app's `TrackScoping`. Its migrations name no tenant column and use no raw SQL, column-level unique or references, nulling foreign keys or non-btree indexes.

## Running migrations

There is no command-line step: the `kysely.config.ts` files use a dummy dialect and only create files. Tracks are applied in code with `prepareStorage` from [`@thresholdkit/postgres`](../packages/postgres/README.md#usage). `composition.tracks`, from [`defineComposition`](../packages/gateway/README.md), holds them in the order they run.

## Review checklist

- In a plan review, identify the database actions before implementation, say which project rule each meets or breaks, and list the required verification commands.
- The migration was created by the command above. If that cannot be shown, report it as unverified.
- `up` and `down` are reversible, with correct dependency and cascade handling and safe lock behaviour.
- Multi-step changes are in a transaction. Constraints, indexes, access control and rollback impact are reviewed.
- Migration files over 700 lines are flagged; prefer smaller, ordered, reversible steps. Keep related integrity constraints together when splitting would weaken correctness, atomicity or safety, and say why.
- No redundancy: find existing ids and join paths before accepting a new identity, a copied field or derivable owner data. Report it with evidence and a minimal safe alternative, or state that none was found and what was checked. Composite enforcement, snapshots and measured denormalization can be justified.
- Raw SQL or a new helper has a stated reason why builders and existing helpers cannot do it.
- After a schema change, `vp run gen:db` was run.
