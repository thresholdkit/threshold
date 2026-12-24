// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { Kysely } from "kysely";

import { defineNamedRows, namedModes } from "./defineNamedRows";

const BOARDS_SCHEMA = "boards";

const names = { boards: "uuid", shared: "flag", workspaces: "uuid" } as const;
const rows = defineNamedRows({ inTransaction: namedModes.replace, names, schema: BOARDS_SCHEMA, tables: {} });

const query = (db: Kysely<unknown>) => db.$extendTables<{ boards: { id: string } }>().selectFrom("boards").select("id");

export const readOfNothing = (db: Kysely<unknown>) =>
  rows.readNamed({
    db,
    // @ts-expect-error at least one list must be named
    named: {},
    query
  });

export const writeOfNothing = (db: Kysely<unknown>) =>
  rows.withNamed({
    db,
    // @ts-expect-error at least one list must be named
    named: {},
    run: async () => undefined
  });

export const flagWithFalse = (db: Kysely<unknown>) =>
  rows.readNamed({
    db,
    // @ts-expect-error a flag is named with `true` or left out
    named: { shared: false },
    query
  });

export const flagWithValues = (db: Kysely<unknown>) =>
  rows.readNamed({
    db,
    // @ts-expect-error a flag holds no values
    named: { shared: ["x"] },
    query
  });

export const listWithoutValues = (db: Kysely<unknown>) =>
  rows.readNamed({
    db,
    // @ts-expect-error a list of uuids takes values
    named: { boards: true },
    query
  });

export const unknownList = (db: Kysely<unknown>) =>
  rows.readNamed({
    db,
    // @ts-expect-error there is no list of this name
    named: { boards: [], owners: [] },
    query
  });

export const noModeChosen = () =>
  // @ts-expect-error what a transaction does with older names is a choice to make
  defineNamedRows({ names, schema: BOARDS_SCHEMA, tables: {} });

export const readListWithWrites = defineNamedRows({
  inTransaction: namedModes.replace,
  names,
  schema: BOARDS_SCHEMA,
  tables: {
    boards: [
      {
        column: "id",
        command: "select",
        named: "boards",
        // @ts-expect-error a list for reading writes no row
        writesAlsoMatch: [{ column: "workspace_id", named: "workspaces" }]
      }
    ]
  }
});

export const flagOfAColumn = defineNamedRows({
  inTransaction: namedModes.replace,
  names,
  schema: BOARDS_SCHEMA,
  tables: {
    // @ts-expect-error a flag compares no column
    boards: [{ column: "id", named: "shared" }]
  }
});

export const listWithoutColumn = defineNamedRows({
  inTransaction: namedModes.replace,
  names,
  schema: BOARDS_SCHEMA,
  tables: {
    // @ts-expect-error a list of values needs the column that holds them
    boards: [{ named: "boards" }]
  }
});

export const nullConditionOnAList = defineNamedRows({
  inTransaction: namedModes.replace,
  names,
  schema: BOARDS_SCHEMA,
  tables: {
    // @ts-expect-error only a flag is limited to rows where a column is null
    boards: [{ column: "id", named: "boards", whereNull: "workspace_id" }]
  }
});
