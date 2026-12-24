// Only a server enforces policies and keeps settings on a pooled connection: what a login that does not own the tables
// sees and changes with the rows it names.
import { type Kysely, sql } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import {
  ADA,
  BEN,
  CHORES,
  IDEAS,
  IDEAS_TOKEN,
  OTHER_WORKSPACE,
  PLANS,
  PLANS_TOKEN,
  WORKSPACE,
  BOARDS_SCHEMA,
  boardRows,
  boardsOf,
  defineBoardRows,
  failureCodeOf,
  withBoards
} from "./boards.testUtils";
import { namedModes } from "./defineNamedRows";

const boardIds = (db: Kysely<unknown>) => boardsOf(db).selectFrom("boards").select("id").orderBy("id");
const memberships = (db: Kysely<unknown>) =>
  boardsOf(db).selectFrom("members").select(["board_id as boardId", "subject"]).orderBy("board_id").orderBy("subject");
const notices = (db: Kysely<unknown>) => boardsOf(db).selectFrom("notices").select("body").orderBy("body");
const settingNames = (db: Kysely<unknown>) => boardsOf(db).selectFrom("settings").select("name").orderBy("name");
const workspaceIds = (db: Kysely<unknown>) => boardsOf(db).selectFrom("workspaces").select("id").orderBy("id");

describe("a table that a call does not name", () => {
  it("is refused when nothing was named, on a new connection and on one that was used before", async () => {
    await withBoards(async ({ runtime }) => {
      const unnamed = () => failureCodeOf(boardIds(runtime).execute());
      const onNewConnection = await unnamed();

      await boardRows.readNamed({ db: runtime, named: { board_ids: [PLANS] }, query: boardIds });

      expect([onNewConnection, await unnamed()]).toStrictEqual(["42704", "22P02"]);
    });
  });

  it.each(Object.values(namedModes))("fails in %s mode, outside a transaction and inside one", async (mode) => {
    await withBoards(async ({ runtime }) => {
      const read = (db: Kysely<unknown>) =>
        defineBoardRows(mode).readNamed({ db, named: { board_ids: [PLANS] }, query: workspaceIds });

      expect([
        await failureCodeOf(read(runtime)),
        await failureCodeOf(runtime.transaction().execute(read))
      ]).toStrictEqual(["22P02", "22P02"]);
    });
  });

  it("fails in a join with a named one", async () => {
    await withBoards(async ({ runtime }) => {
      const read = boardRows.readNamed({
        db: runtime,
        named: { board_ids: [PLANS] },
        query: (db) =>
          boardsOf(db)
            .selectFrom("boards")
            .innerJoin("workspaces", "workspaces.id", "boards.workspace_id")
            .select("boards.id")
      });

      expect(await failureCodeOf(read)).toBe("22P02");
    });
  });

  // `workspace_ids` is only what a written board must match, so naming it does not open the boards.
  it("stays refused when the call names only what its written rows must match", async () => {
    await withBoards(async ({ runtime }) => {
      const read = boardRows.readNamed({ db: runtime, named: { workspace_ids: [WORKSPACE] }, query: boardIds });

      expect(await failureCodeOf(read)).toBe("22P02");
    });
  });

  it("never shows a row when it has no policy", async () => {
    await withBoards(async ({ owner, runtime }) => {
      await boardsOf(owner).insertInto("audit_entries").values({ id: PLANS }).execute();

      const rows = await boardRows.readNamed({
        db: runtime,
        named: { board_ids: [PLANS] },
        query: (db) => boardsOf(db).selectFrom("audit_entries").select("id")
      });

      expect(rows).toStrictEqual([]);
    });
  });
});

describe("the lists of a named table", () => {
  it("show only the named rows, whatever the query leaves out", async () => {
    await withBoards(async ({ runtime }) => {
      const read = (named: { board_ids: string[] }) => boardRows.readNamed({ db: runtime, named, query: boardIds });
      const raw = await boardRows.withNamed({
        db: runtime,
        named: { board_ids: [PLANS] },
        run: (tx) =>
          sql<{ id: string }>`select id from ${sql.id(BOARDS_SCHEMA, "boards")} where id = ${IDEAS} or true`.execute(tx)
      });

      expect([await read({ board_ids: [PLANS] }), await read({ board_ids: [] }), raw.rows]).toStrictEqual([
        [{ id: PLANS }],
        [],
        [{ id: PLANS }]
      ]);
    });
  });

  it("show fewer rows, without an error, when one of them is forgotten", async () => {
    await withBoards(async ({ runtime }) => {
      const read = (named: { board_ids?: string[]; member_subjects: string[] }) =>
        boardRows.readNamed({ db: runtime, named, query: memberships });

      expect([
        await read({ board_ids: [CHORES], member_subjects: [ADA] }),
        await read({ member_subjects: [ADA] })
      ]).toStrictEqual([
        [
          { boardId: PLANS, subject: ADA },
          { boardId: IDEAS, subject: ADA },
          { boardId: CHORES, subject: BEN }
        ],
        [
          { boardId: PLANS, subject: ADA },
          { boardId: IDEAS, subject: ADA }
        ]
      ]);
    });
  });

  it("open every table that shares one of them", async () => {
    await withBoards(async ({ runtime }) => {
      const read = boardRows.readNamed({
        db: runtime,
        named: { board_ids: [IDEAS] },
        query: (db) =>
          boardsOf(db)
            .selectFrom("boards")
            .innerJoin("members", "members.board_id", "boards.id")
            .select(["boards.title", "members.subject"])
      });

      expect(await read).toStrictEqual([{ subject: ADA, title: "ideas" }]);
    });
  });

  it("find a row by its bytes", async () => {
    await withBoards(async ({ runtime }) => {
      const found = await boardRows.readNamed({
        db: runtime,
        named: { token_hashes: [IDEAS_TOKEN] },
        query: (db) => boardsOf(db).selectFrom("tokens").select("board_id as boardId")
      });

      expect(found).toStrictEqual([{ boardId: IDEAS }]);
    });
  });
});

describe("a flag", () => {
  it("opens the rows of its condition, and nothing when it is left out", async () => {
    await withBoards(async ({ runtime }) => {
      const read = (named: { notice_boards: string[]; public_notices?: true }) =>
        boardRows.readNamed({ db: runtime, named, query: notices });

      expect([
        await read({ notice_boards: [], public_notices: true }),
        await read({ notice_boards: [PLANS] }),
        await read({ notice_boards: [PLANS], public_notices: true })
      ]).toStrictEqual([
        [{ body: "for everyone" }],
        [{ body: "on plans" }],
        [{ body: "for everyone" }, { body: "on plans" }]
      ]);
    });
  });

  it("opens the whole table when it has no condition", async () => {
    await withBoards(async ({ runtime }) => {
      const read = (named: { every_setting: true } | { setting_names: string[] }) =>
        boardRows.readNamed({ db: runtime, named, query: settingNames });

      expect([await read({ every_setting: true }), await read({ setting_names: ["theme"] })]).toStrictEqual([
        [{ name: "locale" }, { name: "theme" }],
        [{ name: "theme" }]
      ]);
    });
  });

  it("opens nothing when its setting holds false", async () => {
    await withBoards(async ({ runtime }) => {
      const rows = await boardRows.withNamed({
        db: runtime,
        named: { notice_boards: [], setting_names: [] },
        run: async (tx) => {
          for (const list of ["public_notices", "every_setting"]) {
            await tx
              .selectNoFrom((eb) =>
                eb
                  .fn("set_config", [eb.val(`threshold.named.${BOARDS_SCHEMA}.${list}`), eb.val("{f}"), eb.val(true)])
                  .as("set")
              )
              .execute();
          }

          return [await notices(tx).execute(), await settingNames(tx).execute()];
        }
      });

      expect(rows).toStrictEqual([[], []]);
    });
  });
});

describe("writes", () => {
  const board = { id: "bbbbbbbb-0000-4000-8000-000000000004", title: "new", workspace_id: WORKSPACE };
  const add = ({ db, ids, workspaces }: { db: Kysely<unknown>; ids: string[]; workspaces?: string[] }) =>
    boardRows.withNamed({
      db,
      named: workspaces === undefined ? { board_ids: ids } : { board_ids: ids, workspace_ids: workspaces },
      run: (tx) => boardsOf(tx).insertInto("boards").values(board).execute()
    });

  it("add a row only when it and its parent are named", async () => {
    await withBoards(async ({ runtime }) => {
      const refused = [
        await failureCodeOf(add({ db: runtime, ids: [PLANS], workspaces: [WORKSPACE] })),
        await failureCodeOf(add({ db: runtime, ids: [board.id], workspaces: [OTHER_WORKSPACE] })),
        await failureCodeOf(add({ db: runtime, ids: [board.id] }))
      ];

      expect(refused).toStrictEqual(["42501", "42501", "22P02"]);
      await expect(add({ db: runtime, ids: [board.id], workspaces: [WORKSPACE] })).resolves.toBeDefined();
    });
  });

  it("move a row only to a named parent", async () => {
    await withBoards(async ({ runtime }) => {
      const move = (workspaces: string[]) =>
        boardRows.withNamed({
          db: runtime,
          named: { board_ids: [PLANS], workspace_ids: workspaces },
          run: (tx) =>
            boardsOf(tx).updateTable("boards").set({ workspace_id: OTHER_WORKSPACE }).executeTakeFirstOrThrow()
        });

      expect(await failureCodeOf(move([WORKSPACE]))).toBe("42501");
      const moved = await move([OTHER_WORKSPACE]);

      expect(moved.numUpdatedRows).toBe(1n);
    });
  });

  it("change nothing through a list that is for reading", async () => {
    await withBoards(async ({ owner, runtime }) => {
      const removed = await boardRows.withNamed({
        db: runtime,
        named: { member_subjects: [ADA] },
        run: (tx) => boardsOf(tx).deleteFrom("members").executeTakeFirstOrThrow()
      });

      expect(removed.numDeletedRows).toBe(0n);
      const kept = await memberships(owner).execute();

      expect(kept.map(({ subject }) => subject)).toStrictEqual([BEN, ADA, ADA, BEN]);
    });
  });

  // Postgres applies the UPDATE policies to a read that locks rows, and a list for reading has none.
  it("lock no rows that only a list for reading shows", async () => {
    await withBoards(async ({ runtime }) => {
      const locked = await boardRows.withNamed({
        db: runtime,
        named: { member_subjects: [ADA] },
        run: (tx) => memberships(tx).forShare().execute()
      });

      expect(locked).toStrictEqual([]);
    });
  });
});

describe("calls that share a transaction", () => {
  const namedTwice =
    (mode: "add" | "replace") =>
    async ({ runtime }: { runtime: Kysely<unknown> }) => {
      const rows = defineBoardRows(mode);

      return rows.withNamed({
        db: runtime,
        named: { board_ids: [PLANS], member_subjects: [BEN] },
        run: async (tx) => {
          const byRead = await rows.readNamed({ db: tx, named: { board_ids: [IDEAS] }, query: boardIds });

          return { after: await boardIds(tx).execute(), byRead, members: await memberships(tx).execute() };
        }
      });
    };

  it("see only what the latest call named when it replaces", async () => {
    await withBoards(async (logins) => {
      const seen = await namedTwice(namedModes.replace)(logins);

      expect(seen).toStrictEqual({
        after: [{ id: IDEAS }],
        byRead: [{ id: IDEAS }],
        members: [{ boardId: IDEAS, subject: ADA }]
      });
    });
  });

  it("see what every call named when they add up, also in other lists", async () => {
    await withBoards(async (logins) => {
      const seen = await namedTwice(namedModes.add)(logins);

      expect(seen).toStrictEqual({
        after: [{ id: PLANS }, { id: IDEAS }],
        byRead: [{ id: PLANS }, { id: IDEAS }],
        members: [
          { boardId: PLANS, subject: BEN },
          { boardId: PLANS, subject: ADA },
          { boardId: IDEAS, subject: ADA },
          { boardId: CHORES, subject: BEN }
        ]
      });
    });
  });

  it("keep a table open that an earlier call named, when they add up", async () => {
    await withBoards(async ({ runtime }) => {
      const rows = defineBoardRows(namedModes.add);
      const seen = await rows.withNamed({
        db: runtime,
        named: { workspace_ids: [WORKSPACE] },
        run: async (tx) => {
          await rows.readNamed({ db: tx, named: { token_hashes: [PLANS_TOKEN] }, query: (db) => db.selectNoFrom([]) });

          return workspaceIds(tx).execute();
        }
      });

      expect(seen).toStrictEqual([{ id: WORKSPACE }]);
    });
  });
});

describe("readNamedOrThrow", () => {
  const firstBoard = (db: Kysely<unknown>) =>
    boardRows.readNamedOrThrow({ db, named: { board_ids: [PLANS] }, query: boardIds });

  it("returns the one row of a query, outside a transaction and inside one", async () => {
    await withBoards(async ({ runtime }) => {
      const rows = [await firstBoard(runtime), await runtime.transaction().execute(firstBoard)];

      expect(rows).toStrictEqual([{ id: PLANS }, { id: PLANS }]);
    });
  });

  it("rejects when no row matches", async () => {
    await withBoards(async ({ runtime }) => {
      const read = boardRows.readNamedOrThrow({ db: runtime, named: { board_ids: [] }, query: boardIds });

      await expect(read).rejects.toThrow("The query returned no row");
    });
  });
});
