// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { Kysely } from "kysely";

import { defineNamedRows, namedModes } from "./defineNamedRows";

const BOARDS_SCHEMA = "boards";

type BoardsDb = { cards: { board_id: string; position: number } };

const rows = defineNamedRows({
  inTransaction: namedModes.add,
  names: { boards: "uuid", shared: "flag", tokens: "bytea" },
  schema: BOARDS_SCHEMA,
  tables: {}
});

const cardsOf = (db: Kysely<unknown>) =>
  db.$extendTables<BoardsDb>().selectFrom("cards").select(["board_id as boardId", "position"]);

export const unknownList = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error there is no list of this name
    named: { boards: "boardId", owners: "boardId" },
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const unknownColumn = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error the found rows have no column of this name
    named: { boards: "board_id" },
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const numberColumn = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error a list of uuids cannot hold numbers
    named: { boards: "position" },
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const textAsBytes = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error a list of bytea cannot hold text
    named: { tokens: "boardId" },
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const filledFlag = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error a flag holds no values
    named: { shared: "boardId" },
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const nothingNamed = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    // @ts-expect-error at least one list must be named
    named: {},
    read: (card) => db.selectFrom(card.as("c")).select("c.boardId")
  });

export const unselectedColumnOfFoundRows = (db: Kysely<unknown>) =>
  rows.nameFound({
    as: "card",
    db,
    found: cardsOf(db),
    named: { boards: "boardId" },
    // @ts-expect-error the found rows hold only what `found` selected
    read: (card) => db.selectFrom(card.as("c")).select("c.title")
  });
