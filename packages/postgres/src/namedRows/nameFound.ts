import type { Nullable } from "@thresholdkit/utilities";
import type { AliasableExpression, Kysely, SelectQueryBuilder } from "kysely";

import type { NamedType, namedTypes } from "./namedRowPolicy";

import { columnValues, cteRows } from "./expressions/namedSettings";
import { type ListDefinition, nameLists, namingStyles } from "./listSettings";
import { NAMED, ROWS, readAfterNaming } from "./readAfterNaming";

type ColumnValue = { bytea: Buffer; uuid: string; varchar: string };

// A flag holds no values, so no column fills it.
type ColumnList<Names> = {
  [List in keyof Names]: Names[List] extends typeof namedTypes.flag ? never : List;
}[keyof Names] &
  string;

// The columns of `Found` whose values a list of this type can hold.
type ColumnOfType<Found, Type extends NamedType> = Type extends keyof ColumnValue
  ? {
      [Column in keyof Found]: Found[Column] extends Nullable<ColumnValue[Type]> ? Column : never;
    }[keyof Found] &
      string
  : never;

type ColumnsByList<Names extends Readonly<Record<string, NamedType>>, Found> = {
  [List in ColumnList<Names>]: ColumnOfType<Found, Names[List]>;
};

// At least one list, each with the column of the found rows that fills it.
export type FoundColumns<Names extends Readonly<Record<string, NamedType>>, Found> = Partial<
  ColumnsByList<Names, Found>
> &
  { [List in ColumnList<Names>]: Pick<ColumnsByList<Names, Found>, List> }[ColumnList<Names>];

export const defineNameFound =
  <Names extends Readonly<Record<string, NamedType>>>(definition: ListDefinition & { names: Names }) =>
  // Reads rows, names rows by their columns and reads on, all in one statement. `read` is the only way to the found
  // rows, and it runs after they are named.
  <FoundDB, FoundTB extends keyof FoundDB, Found, DB, TB extends keyof DB, Row>({
    as,
    db,
    found,
    named,
    read
  }: {
    // The name of the CTE that holds the found rows. A table of this name is hidden from the statement, and so are
    // the rows of an outer `nameFound` with the same name.
    as: string;
    db: Kysely<unknown>;
    found: SelectQueryBuilder<FoundDB, FoundTB, Found>;
    named: FoundColumns<Names, NoInfer<Found>>;
    read: (found: AliasableExpression<Found>) => SelectQueryBuilder<DB, TB, Row>;
  }): SelectQueryBuilder<{ [ROWS]: Row }, typeof ROWS, Row> => {
    // Postgres refuses two CTEs of one name.
    if (as === NAMED) {
      throw new TypeError(`nameFound cannot call its found rows ${NAMED}, the name of the step that names them`);
    }

    const columns: Readonly<Record<string, string | undefined>> = named;
    const values = new Map(
      Object.entries(columns).flatMap(([list, column]) =>
        column === undefined ? [] : [[list, columnValues({ column, from: as })] as const]
      )
    );
    const statement = readAfterNaming({
      db,
      found: { as, rows: found },
      query: read(cteRows<Found>(as)),
      settings: nameLists({ definition, named: values, style: namingStyles.found })
    });

    // The statement is one more level of the query, so only its rows can be filtered or ordered.
    return db.selectFrom(statement.as(ROWS)).selectAll(ROWS).$castTo<Row>();
  };
