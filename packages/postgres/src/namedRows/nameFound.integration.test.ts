// Naming the rows that a statement just found depends on the order in which Postgres runs its steps, which only a
// server shows: several, no and nested found rows, on one connection, in a transaction and prepared.
import type { Kysely } from "kysely";

import { describe, expect } from "vite-plus/test";

import { prepared } from "../expressions/prepared";
import {
  ADA,
  BEN,
  BOARDS_SCHEMA,
  CHORES,
  IDEAS,
  IDEAS_TOKEN,
  PLANS,
  PLANS_TOKEN,
  boardRows,
  boardsOf,
  failureCodeOf,
  itWithBoards
} from "./boards.testUtils";

const invitesOf = ({ db, token }: { db: Kysely<unknown>; token: Buffer }) =>
  boardsOf(db).selectFrom("tokens").select("board_id as boardId").where("hash", "=", token);

// The token names its board, the board names its members, and the members show every board they are on.
const boardsOfMembers = ({ db, token }: { db: Kysely<unknown>; token: Buffer }) =>
  boardRows.nameFound({
    as: "invite",
    // A handle with a schema must not add it to the names of the found rows.
    db: db.withSchema(BOARDS_SCHEMA),
    found: invitesOf({ db, token }),
    named: { board_ids: "boardId" },
    read: (invite) =>
      boardRows.nameFound({
        as: "member",
        db,
        found: boardsOf(db)
          .selectFrom("members")
          .innerJoin(invite.as("i"), "i.boardId", "members.board_id")
          .select("members.subject"),
        named: { member_subjects: "subject" },
        read: (member) =>
          boardsOf(db)
            .selectFrom("members")
            .select(["members.board_id as boardId", "members.subject"])
            .where((eb) => eb("members.subject", "in", eb.selectFrom(member.as("m")).select("m.subject")))
            .orderBy("members.board_id")
            .orderBy("members.subject")
      })
  });

const PLANS_MEMBERSHIPS = [
  { boardId: PLANS, subject: BEN },
  { boardId: PLANS, subject: ADA },
  { boardId: IDEAS, subject: ADA },
  { boardId: CHORES, subject: BEN }
];
const IDEAS_MEMBERSHIPS = [
  { boardId: PLANS, subject: ADA },
  { boardId: IDEAS, subject: ADA }
];

const readByToken = ({ db, token }: { db: Kysely<unknown>; token: Buffer }) =>
  boardRows.readNamed({
    db,
    named: { token_hashes: [token] },
    query: (named) => boardsOfMembers({ db: named, token })
  });

const noticesByToken = ({ db, token }: { db: Kysely<unknown>; token: Buffer }) =>
  boardRows.readNamed({
    db,
    named: { public_notices: true, token_hashes: [token] },
    query: (named) =>
      boardRows.nameFound({
        as: "invite",
        db: named,
        found: invitesOf({ db: named, token }),
        named: { notice_boards: "boardId" },
        read: () => boardsOf(named).selectFrom("notices").select("body").orderBy("body")
      })
  });

describe("nameFound", () => {
  itWithBoards("names every found row, also in nested steps", async ({ runtime }) => {
    expect(await readByToken({ db: runtime, token: PLANS_TOKEN })).toStrictEqual(PLANS_MEMBERSHIPS);
  });

  itWithBoards("reads the tables it names only after naming them", async ({ runtime }) => {
    const read = boardRows.readNamed({
      db: runtime,
      named: { token_hashes: [IDEAS_TOKEN] },
      query: (db) =>
        boardRows.nameFound({
          as: "invite",
          db,
          found: invitesOf({ db, token: IDEAS_TOKEN }),
          named: { board_ids: "boardId" },
          read: () =>
            boardsOf(db)
              .selectFrom("boards")
              .innerJoin("members", "members.board_id", "boards.id")
              .select(["boards.title", "members.subject"])
        })
    });

    expect(await read).toStrictEqual([{ subject: ADA, title: "ideas" }]);
  });

  itWithBoards("opens the tables of its lists also when it found nothing", async ({ runtime }) => {
    expect(await readByToken({ db: runtime, token: Buffer.from("no such token") })).toStrictEqual([]);
  });

  itWithBoards("adds to the other lists of a table that the call named", async ({ runtime }) => {
    expect(await noticesByToken({ db: runtime, token: PLANS_TOKEN })).toStrictEqual([
      { body: "for everyone" },
      { body: "on plans" }
    ]);
  });

  itWithBoards("names nothing over to the next call on the same connection", async ({ runtime }) => {
    const tokens = [PLANS_TOKEN, IDEAS_TOKEN, PLANS_TOKEN, IDEAS_TOKEN];
    const seen = [];

    for (const token of tokens) {
      seen.push(await readByToken({ db: runtime, token }));
    }

    expect(seen).toStrictEqual([PLANS_MEMBERSHIPS, IDEAS_MEMBERSHIPS, PLANS_MEMBERSHIPS, IDEAS_MEMBERSHIPS]);
    expect(await failureCodeOf(boardsOf(runtime).selectFrom("members").select("subject").execute())).toBe("22P02");
  });

  itWithBoards("shows nothing that an earlier call of the transaction named", async ({ runtime }) => {
    const seen = await runtime.transaction().execute(async (tx) => {
      const first = await readByToken({ db: tx, token: PLANS_TOKEN });

      return [first, await readByToken({ db: tx, token: IDEAS_TOKEN })];
    });

    expect(seen).toStrictEqual([PLANS_MEMBERSHIPS, IDEAS_MEMBERSHIPS]);
  });

  itWithBoards("leaves a table that it does not name refused", async ({ runtime }) => {
    const read = boardRows.readNamed({
      db: runtime,
      named: { token_hashes: [PLANS_TOKEN] },
      query: (named) =>
        boardRows.nameFound({
          as: "invite",
          db: named,
          found: invitesOf({ db: named, token: PLANS_TOKEN }),
          named: { board_ids: "boardId" },
          read: () => boardsOf(named).selectFrom("notices").select("body")
        })
    });

    expect(await failureCodeOf(read)).toBe("22P02");
  });

  const titleAs = ({ as, db }: { as: string; db: Kysely<unknown> }) =>
    boardRows.nameFound({
      as,
      db,
      found: invitesOf({ db, token: IDEAS_TOKEN }),
      named: { board_ids: "boardId" },
      read: () => boardsOf(db).selectFrom("boards").select("title")
    });

  itWithBoards("can call its found rows as it calls its own subquery", async ({ runtime }) => {
    const titles = await boardRows.readNamed({
      db: runtime,
      named: { token_hashes: [IDEAS_TOKEN] },
      query: (db) => titleAs({ as: "rows", db })
    });

    expect(titles).toStrictEqual([{ title: "ideas" }]);
  });

  itWithBoards.for([
    ["a call", false],
    ["a nested call", true]
  ] as const)(
    "refuses the name of its own naming step for the found rows of %s",
    async ([_case, nested], { runtime }) => {
      const read = boardRows.readNamed({
        db: runtime,
        named: { token_hashes: [IDEAS_TOKEN] },
        query: (db) =>
          nested
            ? boardRows.nameFound({
                as: "invite",
                db,
                found: invitesOf({ db, token: IDEAS_TOKEN }),
                named: { board_ids: "boardId" },
                read: () => titleAs({ as: "threshold_named_rows", db })
              })
            : titleAs({ as: "threshold_named_rows", db })
      });

      await expect(read).rejects.toThrow(TypeError);
    }
  );

  itWithBoards.for([
    ["outside a transaction", false],
    ["inside a transaction", true]
  ])("is prepared %s when the query of readNamed is marked", async ([_case, inTransaction], { runtime }) => {
    const read = ({ db, token }: { db: Kysely<unknown>; token: Buffer }) =>
      boardRows.readNamed({
        db,
        named: { token_hashes: [token] },
        query: (named) => prepared(boardsOfMembers({ db: named, token }))
      });
    // More runs than Postgres needs before it may choose a generic plan.
    const rounds = Array.from({ length: 4 });
    const tokens = rounds.flatMap(() => [PLANS_TOKEN, IDEAS_TOKEN]);
    const readAll = async (db: Kysely<unknown>) => {
      const seen = [];

      for (const token of tokens) {
        seen.push(await read({ db, token }));
      }

      return seen;
    };
    const seen = inTransaction ? await runtime.transaction().execute(readAll) : await readAll(runtime);
    const statements = await runtime
      .$extendTables<{
        "pg_catalog.pg_prepared_statements": { custom_plans: number; generic_plans: number; name: string };
      }>()
      .selectFrom("pg_catalog.pg_prepared_statements")
      .select((eb) => eb(eb.ref("generic_plans"), "+", eb.ref("custom_plans")).as("runs"))
      .execute();

    expect(seen).toStrictEqual(rounds.flatMap(() => [PLANS_MEMBERSHIPS, IDEAS_MEMBERSHIPS]));
    // One statement, and every call ran it.
    expect(statements).toStrictEqual([{ runs: tokens.length }]);
  });
});
