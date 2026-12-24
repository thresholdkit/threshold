import type { Nullable } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { expectTypeOf } from "vite-plus/test";

import { prepared } from "../expressions/prepared";
import { defineNamedRows, namedModes } from "./defineNamedRows";

const BOARDS_SCHEMA = "boards";

type BoardsDb = {
  cards: { board_id: string; title: string };
  invites: { board_id: string; token: Buffer };
  members: { board_id: Nullable<string>; subject: string };
};

const rows = defineNamedRows({
  inTransaction: namedModes.replace,
  names: { boards: "uuid", shared: "flag", subjects: "varchar", tokens: "bytea" },
  schema: BOARDS_SCHEMA,
  tables: {
    cards: [{ column: "board_id", named: "boards" }],
    invites: [{ column: "token", named: "tokens" }],
    members: [
      { column: "subject", command: "select", named: "subjects" },
      { named: "shared", whereNull: "board_id" }
    ]
  }
});

declare const db: Kysely<unknown>;
declare const token: Buffer;

const boardsOf = (handle: Kysely<unknown>) => handle.$extendTables<BoardsDb>().withSchema(BOARDS_SCHEMA);

export const nested = async () => {
  const cards = await rows.readNamed({
    db,
    named: { tokens: [token] },
    query: (named) =>
      rows.nameFound({
        as: "invite",
        db: named,
        found: boardsOf(named).selectFrom("invites").select(["board_id as boardId", "token"]),
        named: { boards: "boardId", tokens: "token" },
        read: (invite) =>
          rows.nameFound({
            as: "member",
            db: named,
            found: boardsOf(named)
              .selectFrom("members")
              .innerJoin(invite.as("i"), "i.boardId", "members.board_id")
              .select(["members.subject", "members.board_id as boardId"]),
            named: { boards: "boardId", subjects: "subject" },
            read: (member) =>
              boardsOf(named)
                .selectFrom(member.as("m"))
                .innerJoin("cards", "cards.board_id", "m.boardId")
                .select(["cards.title", "m.subject"])
          })
      })
  });

  expectTypeOf(cards).toEqualTypeOf<{ subject: string; title: string }[]>();
};

const found = boardsOf(db).selectFrom("cards").select("board_id as boardId");
const next = rows.nameFound({
  as: "card",
  db,
  found,
  named: { boards: "boardId" },
  read: (card) => boardsOf(db).selectFrom(card.as("c")).select("c.boardId")
});

expectTypeOf(next.executeTakeFirst()).resolves.toEqualTypeOf<{ boardId: string } | undefined>();
expectTypeOf(prepared(next)).toEqualTypeOf(next);
