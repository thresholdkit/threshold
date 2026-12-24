import type { Nullable } from "@thresholdkit/utilities";

import { getErrorCode } from "@thresholdkit/engine";
import { createItWithServerLogin } from "@thresholdkit/postgres-testkit/vitest";
import { Kysely, PostgresDialect } from "kysely";

import { createPool } from "../connections/pools";
import { reconcileModes } from "../tenants/storageHooks";
import { componentTenancies, defineComponentDescriptor } from "../tracks/componentDescriptor";
import { prepareStorage } from "../tracks/prepareStorage";
import { type NamedMode, defineNamedRows, namedModes } from "./defineNamedRows";
import { protectNamedRows } from "./protectNamedRows";

export const BOARDS_SCHEMA = "boards";
export const BOARDS_TRACK = "boards";

// `board_ids` protects boards and members, so one list opens two tables. `audit_entries` has no policies.
export const defineBoardRows = (inTransaction: NamedMode) =>
  defineNamedRows({
    inTransaction,
    names: {
      board_ids: "uuid",
      every_setting: "flag",
      member_subjects: "varchar",
      notice_boards: "uuid",
      public_notices: "flag",
      setting_names: "varchar",
      token_hashes: "bytea",
      workspace_ids: "uuid"
    },
    schema: BOARDS_SCHEMA,
    tables: {
      audit_entries: [],
      boards: [
        { column: "id", named: "board_ids", writesAlsoMatch: [{ column: "workspace_id", named: "workspace_ids" }] }
      ],
      members: [
        { column: "board_id", named: "board_ids" },
        { column: "subject", command: "select", named: "member_subjects" }
      ],
      notices: [
        { column: "board_id", named: "notice_boards" },
        { named: "public_notices", whereNull: "board_id" }
      ],
      settings: [{ column: "name", command: "select", named: "setting_names" }, { named: "every_setting" }],
      tokens: [{ column: "hash", named: "token_hashes" }],
      workspaces: [{ column: "id", named: "workspace_ids" }]
    }
  });

export const boardRows = defineBoardRows(namedModes.replace);

export type BoardsDb = {
  audit_entries: { id: string };
  boards: { id: string; title: string; workspace_id: string };
  members: { board_id: string; subject: string };
  notices: { board_id: Nullable<string>; body: string };
  settings: { name: string };
  tokens: { board_id: string; hash: Buffer };
  workspaces: { id: string };
};

export const boardsOf = (db: Kysely<unknown>) => db.$extendTables<BoardsDb>().withSchema(BOARDS_SCHEMA);

export const boardsTrack = defineComponentDescriptor({
  name: BOARDS_TRACK,
  namedRows: boardRows.policies,
  provider: {
    getMigrations: async () => ({
      "1798000000000_boards": {
        up: async (db: Kysely<unknown>) => {
          await db.schema.createSchema(BOARDS_SCHEMA).execute();

          const { schema } = db.withSchema(BOARDS_SCHEMA);

          await schema.createTable("audit_entries").addColumn("id", "uuid").execute();
          await schema
            .createTable("boards")
            .addColumn("id", "uuid", (column) => column.primaryKey())
            .addColumn("title", "text", (column) => column.notNull())
            .addColumn("workspace_id", "uuid", (column) => column.notNull())
            .execute();
          await schema
            .createTable("members")
            .addColumn("board_id", "uuid", (column) => column.notNull())
            .addColumn("subject", "varchar(64)", (column) => column.notNull())
            .execute();
          await schema.createTable("notices").addColumn("board_id", "uuid").addColumn("body", "text").execute();
          await schema.createTable("settings").addColumn("name", "varchar(64)").execute();
          await schema.createTable("tokens").addColumn("board_id", "uuid").addColumn("hash", "bytea").execute();
          await schema.createTable("workspaces").addColumn("id", "uuid").execute();

          for (const [table, policies] of Object.entries(boardRows.policies.tables)) {
            await protectNamedRows({ db, policies, schema: BOARDS_SCHEMA, table });
          }
        }
      }
    })
  },
  schema: BOARDS_SCHEMA,
  tenancy: componentTenancies.instance
});

export const startBoards = ({ db, mode }: { db: Kysely<unknown>; mode: "apply" | "check" }) =>
  prepareStorage({ components: [boardsTrack], db, mode: reconcileModes[mode], scoping: null });

export const WORKSPACE = "aaaaaaaa-0000-4000-8000-000000000001";
export const OTHER_WORKSPACE = "aaaaaaaa-0000-4000-8000-000000000002";
export const PLANS = "bbbbbbbb-0000-4000-8000-000000000001";
export const IDEAS = "bbbbbbbb-0000-4000-8000-000000000002";
export const CHORES = "bbbbbbbb-0000-4000-8000-000000000003";
// Every character that means something inside a Postgres array.
export const ADA = String.raw`user:{"a,b\c"}`;
export const BEN = "user:ben";
export const PLANS_TOKEN = Buffer.from("plans token");
export const IDEAS_TOKEN = Buffer.from("ideas token");

const seed = async (db: Kysely<unknown>) => {
  const boards = boardsOf(db);

  await boards
    .insertInto("workspaces")
    .values([{ id: WORKSPACE }, { id: OTHER_WORKSPACE }])
    .execute();
  await boards
    .insertInto("boards")
    .values([
      { id: PLANS, title: "plans", workspace_id: WORKSPACE },
      { id: IDEAS, title: "ideas", workspace_id: WORKSPACE },
      { id: CHORES, title: "chores", workspace_id: OTHER_WORKSPACE }
    ])
    .execute();
  await boards
    .insertInto("members")
    .values([
      { board_id: PLANS, subject: ADA },
      { board_id: PLANS, subject: BEN },
      { board_id: IDEAS, subject: ADA },
      { board_id: CHORES, subject: BEN }
    ])
    .execute();
  await boards
    .insertInto("notices")
    .values([
      { board_id: PLANS, body: "on plans" },
      { board_id: null, body: "for everyone" }
    ])
    .execute();
  await boards
    .insertInto("settings")
    .values([{ name: "locale" }, { name: "theme" }])
    .execute();
  await boards
    .insertInto("tokens")
    .values([
      { board_id: PLANS, hash: PLANS_TOKEN },
      { board_id: IDEAS, hash: IDEAS_TOKEN }
    ])
    .execute();
};

const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, maxLifetimeSeconds: 60 } as const;

// `owner` migrates and writes the rows. The policies apply to `runtime`: the testkit's server login on one connection of
// this package's pool, so each statement meets what the one before it left behind, prepared ones too.
export const itWithBoards = createItWithServerLogin({
  prepare: async ({ db }) => {
    const applied = await startBoards({ db, mode: "apply" });

    if (!applied.ok) {
      throw new Error(`The test database did not migrate: ${applied.code}`, { cause: applied.cause });
    }

    await seed(db);
  },
  schemas: [BOARDS_SCHEMA]
}).extend<{ owner: Kysely<unknown>; runtime: Kysely<unknown> }>({
  owner: async ({ database }, use) => use(database.db),
  runtime: async ({ server }, use) => {
    const { database, host, password, port, user } = server.connection;
    const pool = createPool({
      connection: { database, host, port, ssl: false, user },
      limits: { ...limits, max: 1 },
      password: async () => password
    });

    pool.on("error", () => undefined);

    try {
      await use(new Kysely({ dialect: new PostgresDialect({ pool }) }));
    } finally {
      await pool.end();
    }
  }
});

// The SQLSTATE a statement fails with, or null when it succeeds.
export const failureCodeOf = async (statement: Promise<unknown>) => {
  try {
    await statement;

    return null;
  } catch (error) {
    return getErrorCode(error);
  }
};
