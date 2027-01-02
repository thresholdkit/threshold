import { type Expression, type RawBuilder, sql } from "kysely";

import { type NamedType, arrayTypeNames } from "../namedRowPolicy";

// Kysely has no builders for settings or for reading a CTE by a name that no schema plugin may prefix.
const arrayType = (type: NamedType) => sql.raw(arrayTypeNames[type]);

// The list as it is, and empty where it was never set or nothing named its table.
const current = (setting: string) => sql`coalesce(nullif(current_setting(${sql.lit(setting)}, true), ''), '{}')`;

type ListText = { setting: string; type: NamedType };
// An array parameter, or an expression that yields an array.
type NamedText = ListText & { values: unknown };

export const valuesText = ({ type, values }: NamedText) => sql`${values}::${arrayType(type)}::text`;

export const appendedText = ({ setting, type, values }: NamedText) =>
  sql`(${current(setting)}::${arrayType(type)} || ${values}::${arrayType(type)})::text`;

// Finds no rows.
export const emptyText = () => sql`'{}'`;
export const keptOrEmptyText = ({ setting }: ListText) => current(setting);

// The policies raise on it.
export const unnamedText = () => sql`''`;
export const keptOrUnnamedText = ({ setting }: ListText) =>
  sql`coalesce(current_setting(${sql.lit(setting)}, true), '')`;

export const setSetting = ({ setting, value }: { setting: string; value: RawBuilder<unknown> }) =>
  sql<string>`set_config(${sql.lit(setting)}, ${value}, true)`;

// One value that exists only after every list is set.
export const allSet = (settings: ReadonlyArray<RawBuilder<string>>) => sql<string>`concat(${sql.join(settings)})`;

// Always 0. It makes the read depend on the names.
export const noRowsSkippedAfter = (named: Expression<string>) => sql<number>`length(${named}) * 0`;

export const columnValues = ({ column, from }: { column: string; from: string }) =>
  sql`array(select ${sql.id(from, column)} from ${sql.id(from)})`;

export const cteRows = <Row>(name: string) => sql<Row>`${sql.id(name)}`;
