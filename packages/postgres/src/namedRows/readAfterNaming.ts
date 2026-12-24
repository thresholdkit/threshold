import type { Kysely, RawBuilder, SelectQueryBuilder } from "kysely";

import { noRowsSkippedAfter } from "./expressions/namedSettings";

export const ROWS = "rows";
// The CTE that names the rows. A query must not read a table of this name, which the CTE would hide.
const NAMED = "threshold_named_rows";

// One statement names the rows and reads them. The read is a lateral join that needs the value set_config returned,
// so Postgres cannot start it before the names are set. Should a plan ever do so, the policies raise.
export const readAfterNaming = <DB, TB extends keyof DB, Row>({
  db,
  query,
  settings
}: {
  db: Kysely<unknown>;
  query: SelectQueryBuilder<DB, TB, Row>;
  settings: RawBuilder<string>;
}) =>
  db
    .withTables<Record<string, Record<string, string>>>()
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
