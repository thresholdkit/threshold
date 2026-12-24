import { type Expression, type RawBuilder, sql } from "kysely";

import { type NamedType, arrayTypeNames } from "../namedRowPolicy";

// Kysely has no builders for settings.
const arrayType = (type: NamedType) => sql.raw(arrayTypeNames[type]);

// The list as it is, and empty where it was never set or nothing named its table.
const current = (setting: string) => sql`coalesce(nullif(current_setting(${sql.lit(setting)}, true), ''), '{}')`;

type ListText = { setting: string; type: NamedType };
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
export const allSet = (settings: readonly RawBuilder<string>[]) => sql<string>`concat(${sql.join(settings)})`;

// Always 0. It makes the read depend on the names.
export const noRowsSkippedAfter = (named: Expression<string>) => sql<number>`length(${named}) * 0`;
