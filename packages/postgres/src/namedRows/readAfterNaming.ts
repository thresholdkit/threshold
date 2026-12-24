import type { Kysely, RawBuilder, SelectQueryBuilder } from "kysely";

import { noRowsSkippedAfter } from "./expressions/namedSettings";

export const ROWS = "rows";
// The CTE that names the rows. A query must not read a table of this name, which the CTE would hide.
export const NAMED = "threshold_named_rows";

// Table names that are only known at run time.
type Ctes = Record<string, Record<string, unknown>>;

// One statement names the rows and reads them. The read is a lateral join that needs the value set_config returned,
// so Postgres cannot start it before the names are set. Should a plan ever do so, the policies raise.
export const readAfterNaming = <DB, TB extends keyof DB, Row, FoundDB, FoundTB extends keyof FoundDB, Found>({
  db,
  found,
  query,
  settings
}: {
  db: Kysely<unknown>;
  // Rows that the naming reads, in a CTE of its own so that they are read once.
  found?: { as: string; rows: SelectQueryBuilder<FoundDB, FoundTB, Found> };
  query: SelectQueryBuilder<DB, TB, Row>;
  settings: RawBuilder<string>;
}) => {
  const tables = db.withTables<Ctes>();
  const creator =
    found === undefined
      ? tables
      : tables.with(
          (builder) => builder(found.as).materialized(),
          () => found.rows.$castTo<Record<string, unknown>>()
        );

  return creator
    .with(
      (builder) => builder(NAMED).materialized(),
      (qb) => qb.selectNoFrom(settings.as(NAMED))
    )
    .selectFrom(NAMED)
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom(query.as(ROWS))
          .selectAll()
          .offset(noRowsSkippedAfter(eb.ref(`${NAMED}.${NAMED}`).$castTo<string>()))
          .as(ROWS),
      (join) => join.onTrue()
    )
    .selectAll(ROWS)
    .$castTo<Row>();
};
