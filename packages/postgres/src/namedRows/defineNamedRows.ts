import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely, SelectQueryBuilder } from "kysely";

import { assertNamedRowNames } from "./assertNamedRowNames";
import { assertOneListPerTable } from "./assertOneListPerTable";
import { type NamingStyle, nameLists, namingStyles } from "./listSettings";
import {
  type NamedCondition,
  type NamedRowPolicy,
  type NamedRows,
  type NamedType,
  namedTypes,
  policyCommands
} from "./namedRowPolicy";
import { defineNameFound } from "./nameFound";
import { readAfterNaming } from "./readAfterNaming";

// What a call inside a transaction does with the rows that the transaction named before.
export const namedModes = { add: "add", replace: "replace" } as const;
export type NamedMode = UnionOf<typeof namedModes>;

const transactionStyles: Readonly<Record<NamedMode, NamingStyle>> = {
  add: namingStyles.adding,
  replace: namingStyles.afresh
};

const SETTINGS = "settings";

type ListTypes = Readonly<Record<string, NamedType>>;

type FlagList<Names> = {
  [List in keyof Names]: Names[List] extends typeof namedTypes.flag ? List : never;
}[keyof Names] &
  string;

type ConditionSpec<Names> =
  | { column: string; named: Exclude<keyof Names & string, FlagList<Names>>; whereNull?: never }
  | { column?: never; named: FlagList<Names>; whereNull?: string };

// A list that only reads never writes a row, so it takes no conditions for written rows.
type PolicySpec<Names> = ConditionSpec<Names> &
  (
    | { command?: typeof policyCommands.all; writesAlsoMatch?: ReadonlyList<ConditionSpec<Names>> }
    | { command: typeof policyCommands.select; writesAlsoMatch?: never }
  );

type ListValue = {
  bytea: ReadonlyList<Buffer>;
  flag: true;
  uuid: ReadonlyList<string>;
  varchar: ReadonlyList<string>;
};

type Lists<Names extends ListTypes> = { readonly [List in keyof Names]: ListValue[Names[List]] };

// At least one list: a call that names nothing finds nothing.
type NamedValues<Names extends ListTypes> = Partial<Lists<Names>> &
  { [List in keyof Names]: Pick<Lists<Names>, List> }[keyof Names];

// A flag is named with `true`, which the policy looks for in an array.
const valuesOf = (named: Readonly<Record<string, ListValue[NamedType] | undefined>>) =>
  new Map(
    Object.entries(named).flatMap(([list, value]) =>
      value === undefined ? [] : [[list, value === true ? [value] : value] as const]
    )
  );

// For tables whose rows only a query can tell apart. A transaction names the rows it works with, table by table, and
// Postgres shows no others: a table with no list named raises as soon as it would return a row.
export const defineNamedRows = <const Names extends ListTypes>({
  inTransaction,
  names,
  schema,
  tables
}: {
  inTransaction: NamedMode;
  names: Names;
  schema: string;
  tables: Readonly<Record<string, ReadonlyList<PolicySpec<NoInfer<Names>>>>>;
}) => {
  const conditionColumns = ({ column, whereNull }: ConditionSpec<Names>) =>
    [column, whereNull].filter((name) => name !== undefined);

  assertNamedRowNames({
    columns: Object.values(tables).flatMap((specs) =>
      specs.flatMap((spec) => [spec, ...(spec.writesAlsoMatch ?? [])].flatMap(conditionColumns))
    ),
    lists: Object.keys(names),
    schemas: [schema],
    tables: Object.keys(tables)
  });
  assertOneListPerTable(tables);

  const conditionOf = ({ column, named, whereNull }: ConditionSpec<Names>): NamedCondition => {
    const type = names[named];

    if (type === namedTypes.flag) {
      return { named, type, whereNull: whereNull ?? null };
    }

    if (column === undefined) {
      throw new TypeError(`The list ${named} holds values, so its policy needs a column`);
    }

    return { column, named, type };
  };

  const policyOf = (spec: PolicySpec<Names>): NamedRowPolicy =>
    spec.command === policyCommands.select
      ? { ...conditionOf(spec), command: spec.command, writesAlsoMatch: [] }
      : {
          ...conditionOf(spec),
          command: policyCommands.all,
          writesAlsoMatch: (spec.writesAlsoMatch ?? []).map(conditionOf)
        };

  const policies: NamedRows = {
    schema,
    tables: Object.fromEntries(Object.entries(tables).map(([table, specs]) => [table, specs.map(policyOf)]))
  };
  const definition = { ...policies, names };

  const settingsOf = ({ named, style }: { named: NamedValues<Names>; style: NamingStyle }) =>
    nameLists({ definition, named: valuesOf(named), style });

  // For writes. The names end with the transaction: the one that `db` already is, or a new one.
  const withNamed = async <Result>({
    db,
    named,
    run
  }: {
    db: Kysely<unknown>;
    named: NamedValues<Names>;
    run: (tx: Kysely<unknown>) => Promise<Result>;
  }): Promise<Result> => {
    const nameAndRun = async (tx: Kysely<unknown>) => {
      await tx.selectNoFrom(settingsOf({ named, style: transactionStyles[inTransaction] }).as(SETTINGS)).execute();

      return run(tx);
    };

    return db.isTransaction ? nameAndRun(db) : db.transaction().execute(nameAndRun);
  };

  type ReadArgs<DB, TB extends keyof DB, Row> = {
    db: Kysely<unknown>;
    named: NamedValues<Names>;
    query: (db: Kysely<unknown>) => SelectQueryBuilder<DB, TB, Row>;
  };

  // One statement outside a transaction. Inside one, older names could hide a read that starts too early, so there
  // the names go first, on their own.
  const readNamed = async <DB, TB extends keyof DB, Row>({
    db,
    named,
    query
  }: ReadArgs<DB, TB, Row>): Promise<Row[]> => {
    if (db.isTransaction) {
      return withNamed({ db, named, run: (tx) => query(tx).execute() });
    }

    return readAfterNaming({
      db,
      query: query(db),
      settings: settingsOf({ named, style: namingStyles.afresh })
    }).execute();
  };

  // For a query that always answers one row, such as an aggregate without a group by. No row there is a bug, so it throws.
  const readNamedOrThrow = async <DB, TB extends keyof DB, Row>(args: ReadArgs<DB, TB, Row>): Promise<Row> => {
    const [row] = await readNamed(args);

    if (row === undefined) {
      throw new Error("The query returned no row");
    }

    return row;
  };

  return { nameFound: defineNameFound(definition), policies, readNamed, readNamedOrThrow, withNamed };
};
