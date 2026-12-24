import { type SelectQueryBuilder, sql } from "kysely";

import { PREPARE_MARK } from "../connections/prepareMark";

// Has a pool from `createPool` prepare this query. Only for a query whose SQL text never varies: Postgres keeps one
// statement per text on every connection, so no list that changes length. Mark the query that is executed, not a
// subquery: the mark would name whatever statement holds it.
export const prepared = <DB, TB extends keyof DB, Output>(query: SelectQueryBuilder<DB, TB, Output>) =>
  query.modifyFront(sql.raw(PREPARE_MARK));
