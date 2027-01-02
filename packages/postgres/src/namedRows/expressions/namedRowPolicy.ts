import { type RawBuilder, sql } from "kysely";

import {
  type NamedCondition,
  type NamedRowPolicy,
  type NamedType,
  arrayTypeNames,
  namedSetting,
  namedTypes
} from "../namedRowPolicy";

export const namedPolicyName = ({ named }: { named: string }) => `named_${named}`;

type InSchema = { condition: NamedCondition; schema: string };

// Raises when the transaction named nothing: the setting is then missing, or empty on a connection that was used before.
// The sub-select reads it once per statement. The outer cast makes ANY take it as an array, not as a list of rows.
const anyOfList = ({ named, schema, type, value }: { value: RawBuilder<unknown>; schema: string } & NamedCondition) => {
  const array = sql.raw(arrayTypeNames[type]);

  return sql`${value} = any ((select current_setting(${sql.lit(namedSetting({ named, schema }))})::${array})::${array})`;
};

const conditionSql = ({ condition, schema }: InSchema) => {
  if (condition.type !== namedTypes.flag) {
    return anyOfList({ ...condition, schema, value: sql`${sql.id(condition.column)}` });
  }

  const flag = anyOfList({ ...condition, schema, value: sql`true` });

  return condition.whereNull === null ? flag : sql`${sql.id(condition.whereNull)} is null and ${flag}`;
};

// Without a WITH CHECK clause Postgres applies the USING condition to written rows.
export const createNamedRowPolicy = ({
  policy,
  schema,
  table
}: {
  policy: NamedRowPolicy;
  schema: string;
  table: string;
}) => {
  const { command, writesAlsoMatch } = policy;
  const using = conditionSql({ condition: policy, schema });
  const check =
    writesAlsoMatch.length === 0
      ? sql``
      : sql` with check (${sql.join([using, ...writesAlsoMatch.map((condition) => conditionSql({ condition, schema }))], sql` and `)})`;

  return sql`create policy ${sql.id(namedPolicyName(policy))} on ${sql.id(schema, table)} as permissive for ${sql.raw(command)} using (${using})${check}`;
};

// A column as Postgres prints it: the name of a keyword is in quotes.
type PrintedColumn = { isText: boolean; name: string };

export type PrintedColumns = ReadonlyMap<string, PrintedColumn>;

// Postgres compares a varchar column as text, and prints the cast. A `text` column needs none.
const printedValues: Record<Exclude<NamedType, typeof namedTypes.flag>, (column: PrintedColumn) => string> = {
  bytea: ({ name }) => name,
  uuid: ({ name }) => name,
  varchar: ({ isText, name }) => (isText ? name : `(${name})::text`)
};

const printedAnyOfList = ({ named, schema, type, value }: { value: string; schema: string } & NamedCondition) => {
  const array = arrayTypeNames[type];

  return `(${value} = ANY (( SELECT (current_setting('${namedSetting({ named, schema })}'::text))::${array} AS current_setting)::${array}))`;
};

// The parts that Postgres joins with AND.
const printedParts = ({ columns, condition, schema }: InSchema & { columns: PrintedColumns }) => {
  // A column that the table does not have keeps its name here, and its policy then matches nothing.
  const printedColumn = (column: string) => columns.get(column) ?? { isText: false, name: column };

  if (condition.type !== namedTypes.flag) {
    const value = printedValues[condition.type](printedColumn(condition.column));

    return [printedAnyOfList({ ...condition, schema, value })];
  }

  const flag = printedAnyOfList({ ...condition, schema, value: "true" });

  return condition.whereNull === null ? [flag] : [`(${printedColumn(condition.whereNull).name} IS NULL)`, flag];
};

// Postgres prints one list of ANDs, however the conditions were nested when written.
const printedAll = (parts: ReadonlyArray<string>) => (parts.length === 1 ? parts.join("") : `(${parts.join(" AND ")})`);

// How Postgres prints the conditions above when it lists policies.
export const printedNamedRowPolicy = ({
  columns,
  policy,
  schema
}: {
  columns: PrintedColumns;
  policy: NamedRowPolicy;
  schema: string;
}) => {
  const using = printedParts({ columns, condition: policy, schema });
  const { writesAlsoMatch } = policy;

  return {
    qual: printedAll(using),
    withCheck:
      writesAlsoMatch.length === 0
        ? null
        : printedAll([
            ...using,
            ...writesAlsoMatch.flatMap((condition) => printedParts({ columns, condition, schema }))
          ])
  };
};
