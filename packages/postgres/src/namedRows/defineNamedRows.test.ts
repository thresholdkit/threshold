import { describe, expect, it } from "vite-plus/test";

import { defineNamedRows, namedModes } from "./defineNamedRows";

const BOARDS_SCHEMA = "boards";

describe("defineNamedRows", () => {
  it("gives a policy for all commands unless the list is for reading only", () => {
    const { policies } = defineNamedRows({
      inTransaction: namedModes.replace,
      names: { authors: "varchar", cards: "uuid", shared: "flag" },
      schema: BOARDS_SCHEMA,
      tables: {
        cards: [
          { column: "id", named: "cards" },
          { column: "author", command: "select", named: "authors" },
          { named: "shared", whereNull: "board_id" }
        ]
      }
    });

    expect(policies).toStrictEqual({
      schema: BOARDS_SCHEMA,
      tables: {
        cards: [
          { column: "id", command: "all", named: "cards", type: "uuid", writesAlsoMatch: [] },
          { column: "author", command: "select", named: "authors", type: "varchar", writesAlsoMatch: [] },
          { command: "all", named: "shared", type: "flag", whereNull: "board_id", writesAlsoMatch: [] }
        ]
      }
    });
  });
});

describe("defineNamedRows names", () => {
  const defineWith =
    ({ column = "id", list = "cards", table = "cards" }) =>
    () =>
      defineNamedRows({
        inTransaction: namedModes.replace,
        names: { [list]: "uuid" },
        schema: BOARDS_SCHEMA,
        tables: { [table]: [{ column, named: list }] }
      });

  it.each([
    ["a column", { column: "boardId" }],
    ["a list", { list: "my-cards" }],
    ["a table", { table: "2cards" }]
  ])("refuses %s that Postgres would print in quotes", (_case, names) => {
    expect(defineWith(names)).toThrow(TypeError);
  });

  it("accepts lower case letters, digits and _", () => {
    expect(defineWith({ column: "_id2", list: "cards_2", table: "card_drafts" })).not.toThrow();
  });

  it.each([
    ["a column that only written rows must match", { column: "Board", named: "cards" } as const],
    ["a column that a flag wants null", { named: "shared", whereNull: "Board" } as const]
  ])("refuses %s", (_case, extra) => {
    const define = () =>
      defineNamedRows({
        inTransaction: namedModes.replace,
        names: { cards: "uuid", shared: "flag" },
        schema: BOARDS_SCHEMA,
        tables: { cards: [{ column: "id", named: "cards", writesAlsoMatch: [extra] }] }
      });

    expect(define).toThrow(TypeError);
  });

  it("refuses a table that uses one list twice", () => {
    const define = () =>
      defineNamedRows({
        inTransaction: namedModes.replace,
        names: { cards: "uuid" },
        schema: BOARDS_SCHEMA,
        tables: {
          cards: [
            { column: "id", named: "cards" },
            { column: "parent_id", command: "select", named: "cards" }
          ]
        }
      });

    expect(define).toThrow(
      new TypeError("Table cards uses the list cards twice: a table takes one policy for each list")
    );
  });
});
