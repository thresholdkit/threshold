import type { Nullable, UnionOf, ReadonlyList } from "@thresholdkit/utilities";

export const namedTypes = { bytea: "bytea", flag: "flag", uuid: "uuid", varchar: "varchar" } as const;
export type NamedType = UnionOf<typeof namedTypes>;

export const policyCommands = { all: "all", select: "select" } as const;

// `named` is the list of values a transaction gives before it touches the rows, and `column` holds one of them.
type NamedColumn = { column: string; named: string; type: Exclude<NamedType, typeof namedTypes.flag> };

// A flag holds no values: it is named or not. `whereNull` limits it to the rows where that column is null.
type NamedFlag = { named: string; type: typeof namedTypes.flag; whereNull: Nullable<string> };

export type NamedCondition = NamedColumn | NamedFlag;

// `writesAlsoMatch` holds what a written row must match too. Postgres refuses such a check on a policy for reading.
export type NamedRowPolicy = NamedCondition &
  (
    | { command: typeof policyCommands.all; writesAlsoMatch: ReadonlyList<NamedCondition> }
    | { command: typeof policyCommands.select; writesAlsoMatch: readonly [] }
  );

// The policies that every table of a schema must have. A start refuses a table that is not in the list.
export type NamedRows = { schema: string; tables: Readonly<Record<string, ReadonlyList<NamedRowPolicy>>> };

// Postgres compares a varchar column as text.
export const arrayTypeNames: Readonly<Record<NamedType, string>> = {
  bytea: "bytea[]",
  flag: "boolean[]",
  uuid: "uuid[]",
  varchar: "text[]"
};

// The schema keeps apart two declarations that use the same list name.
export const namedSetting = ({ named, schema }: { named: string; schema: string }) =>
  `threshold.named.${schema}.${named}`;
