// Only a server shows which statements a connection keeps, when it refuses one under its name, and that the pool then
// still answers with the right rows.
import type { TestDatabase } from "@thresholdkit/postgres-testkit";

import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { Kysely, PostgresDialect, sql } from "kysely";
import { describe, expect, vi } from "vite-plus/test";

import type { PrepareFallbackHook } from "./prepareMarked";

import { prepared } from "../expressions/prepared";
import { createPool } from "./pools";

type Tables = { boards: { divisor: number; id: number; owner: string } };

const BOARDS = [
  { divisor: 4, id: 1, owner: "ada" },
  { divisor: 0, id: 2, owner: "grace" },
  { divisor: 5, id: 3, owner: "edsger" }
] as const satisfies Tables["boards"][];
const DIVIDEND = 100;

const itWithBoards = createItWithDatabase(async ({ db }) => {
  await db.schema
    .createTable("boards")
    .addColumn("id", "integer", (column) => column.primaryKey())
    .addColumn("owner", "varchar(20)", (column) => column.notNull())
    .addColumn("divisor", "integer", (column) => column.notNull())
    .execute();
  await db.withTables<Tables>().insertInto("boards").values(BOARDS).execute();
});

// One connection, so that what `pg_prepared_statements` shows is what the queries before it left there.
const withPreparingPool = async ({
  connection,
  onPrepareFallback,
  prepareStatements,
  run
}: {
  connection: TestDatabase["connection"];
  onPrepareFallback?: PrepareFallbackHook;
  prepareStatements?: boolean;
  run: (handles: { db: Kysely<Tables>; pool: ReturnType<typeof createPool> }) => Promise<void>;
}) => {
  const { database, host, password, port, user } = connection;
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits: { connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, max: 1, maxLifetimeSeconds: 900 },
    onPrepareFallback,
    password: async () => password,
    prepareStatements
  });
  pool.on("error", () => undefined);
  const db = new Kysely<Tables>({ dialect: new PostgresDialect({ pool }) });

  try {
    await run({ db, pool });
  } finally {
    await db.destroy();
  }
};

const ownerQuery = ({ db, id }: { db: Kysely<Tables>; id: number }) =>
  db.selectFrom("boards").select("owner").where("id", "=", id);

const readOwner = async ({ db, id }: { db: Kysely<Tables>; id: number }) =>
  prepared(ownerQuery({ db, id })).executeTakeFirstOrThrow();

const readStatements = async (db: Kysely<Tables>) => {
  // Only those that the driver prepared, not those of a `prepare` statement.
  const { rows } = await sql<{ name: string; runs: number }>`
    select name, (generic_plans + custom_plans)::int as runs from pg_prepared_statements where not from_sql
  `.execute(db);

  return rows;
};

// The next query opens a new connection, which has no statements yet.
const dropConnection = async (pool: ReturnType<typeof createPool>) => {
  const client = await pool.connect();
  client.release(true);
};

type RefusalHandles = { admin: Kysely<unknown>; db: Kysely<Tables>; pool: ReturnType<typeof createPool> };

const widenOwner = async (db: Kysely<unknown>) =>
  db.schema
    .alterTable("boards")
    .alterColumn("owner", (column) => column.setDataType("text"))
    .execute();

describe("a pool from createPool", () => {
  itWithBoards("prepares a marked query once and reuses it for every value", async ({ database }) => {
    await withPreparingPool({
      connection: database.connection,
      run: async ({ db }) => {
        expect(await prepared(ownerQuery({ db, id: 1 })).execute()).toStrictEqual([{ owner: "ada" }]);
        expect(await prepared(ownerQuery({ db, id: 2 })).executeTakeFirst()).toStrictEqual({ owner: "grace" });
        expect(await readOwner({ db, id: 3 })).toStrictEqual({ owner: "edsger" });
        expect(await prepared(ownerQuery({ db, id: 4 })).executeTakeFirst()).toBeUndefined();

        expect(await readStatements(db)).toMatchObject([{ runs: 4 }]);
      }
    });
  });

  itWithBoards("prepares no unmarked query, and nothing when switched off", async ({ database }) => {
    await withPreparingPool({
      connection: database.connection,
      run: async ({ db }) => {
        expect(await ownerQuery({ db, id: 1 }).execute()).toStrictEqual([{ owner: "ada" }]);
        expect(await readStatements(db)).toStrictEqual([]);
      }
    });
    await withPreparingPool({
      connection: database.connection,
      prepareStatements: false,
      run: async ({ db }) => {
        expect(await readOwner({ db, id: 1 })).toStrictEqual({ owner: "ada" });
        expect(await readStatements(db)).toStrictEqual([]);
      }
    });
  });

  itWithBoards("leaves callbacks, config objects and pool.query as pg has them", async ({ database }) => {
    await withPreparingPool({
      connection: database.connection,
      run: async ({ db, pool }) => {
        const { sql: text } = prepared(db.selectFrom("boards").select("owner").orderBy("id")).compile();
        const owners = BOARDS.map(({ owner }) => ({ owner }));
        const client = await pool.connect();

        try {
          const { promise, reject, resolve } = Promise.withResolvers<unknown[]>();
          client.query(text, (error, result) => (error instanceof Error ? reject(error) : resolve(result.rows)));

          expect(await promise).toStrictEqual(owners);
          await expect(client.query({ text })).resolves.toMatchObject({ rows: owners });
        } finally {
          client.release();
        }

        await expect(pool.query(text)).resolves.toMatchObject({ rows: owners });
        expect(await readStatements(db)).toStrictEqual([]);
      }
    });
  });

  const refusals = [
    {
      code: "0A000",
      refusal: "a column of its result changed type",
      refuse: async ({ admin }: RefusalHandles) => widenOwner(admin)
    },
    {
      code: "26000",
      refusal: "the session no longer has the statement",
      refuse: async ({ db }: RefusalHandles) => sql`deallocate all`.execute(db)
    },
    {
      code: "42P05",
      refusal: "the session already has the name",
      refuse: async ({ db, pool }: RefusalHandles) => {
        const [statement] = await readStatements(db);
        await dropConnection(pool);
        await sql`prepare ${sql.id(statement?.name ?? "")} as select 1`.execute(db);
      }
    }
  ];

  itWithBoards.for(refusals)(
    "answers and stops preparing the query when $refusal",
    async ({ code, refuse }, { database }) => {
      const onPrepareFallback = vi.fn<PrepareFallbackHook>();

      await withPreparingPool({
        connection: database.connection,
        onPrepareFallback,
        run: async ({ db, pool }) => {
          await readOwner({ db, id: 1 });
          await refuse({ admin: database.db, db, pool });

          expect(await readOwner({ db, id: 3 })).toStrictEqual({ owner: "edsger" });
          expect(await readOwner({ db, id: 2 })).toStrictEqual({ owner: "grace" });
          expect(onPrepareFallback).toHaveBeenCalledTimes(1);
          const fallback = onPrepareFallback.mock.calls[0]?.[0];
          expect(fallback?.error.code).toBe(code);
          // The text is there to find the query by, and holds no parameter value.
          expect(fallback?.text).toBe(prepared(ownerQuery({ db, id: 3 })).compile().sql);

          await dropConnection(pool);
          expect(await readOwner({ db, id: 1 })).toStrictEqual({ owner: "ada" });
          expect(await readStatements(db)).toStrictEqual([]);
        }
      });
    }
  );

  itWithBoards.for([
    {
      failure: "throws",
      hook: () => {
        throw new Error("hook failed");
      }
    },
    { failure: "rejects", hook: async () => Promise.reject(new Error("hook failed")) }
  ])("answers although the fallback hook $failure", async ({ hook }, { database }) => {
    const onPrepareFallback = vi.fn<PrepareFallbackHook>(hook);

    await withPreparingPool({
      connection: database.connection,
      onPrepareFallback,
      run: async ({ db }) => {
        await readOwner({ db, id: 1 });
        await widenOwner(database.db);

        expect(await readOwner({ db, id: 1 })).toStrictEqual({ owner: "ada" });
        expect(onPrepareFallback).toHaveBeenCalledTimes(1);
      }
    });
  });

  itWithBoards(
    "fails a transaction once with the first error, and answers the next transaction",
    async ({ database }) => {
      await withPreparingPool({
        connection: database.connection,
        run: async ({ db }) => {
          await readOwner({ db, id: 1 });
          await widenOwner(database.db);
          const readInTransaction = async () => db.transaction().execute(async (tx) => readOwner({ db: tx, id: 1 }));

          await expect(readInTransaction()).rejects.toMatchObject({ code: "0A000" });
          expect(await readInTransaction()).toStrictEqual({ owner: "ada" });
        }
      });
    }
  );

  itWithBoards(
    "runs a marked query that fails for its own reasons once, and keeps it prepared",
    async ({ database }) => {
      const onPrepareFallback = vi.fn<PrepareFallbackHook>();
      await sql`create sequence runs`.execute(database.db);

      await withPreparingPool({
        connection: database.connection,
        onPrepareFallback,
        run: async ({ db }) => {
          const share = async (id: number) =>
            prepared(
              db
                .selectFrom("boards")
                .select((eb) => [
                  // A sequence keeps its value when the statement fails, so it counts how often the query ran.
                  eb.fn<number>("nextval", [eb.val("runs")]).as("run"),
                  eb(eb.val(DIVIDEND), "/", eb.ref("divisor")).as("share")
                ])
                .where("id", "=", id)
            ).executeTakeFirstOrThrow();

          await expect(share(2)).rejects.toMatchObject({ code: "22012" });
          expect(await share(1)).toStrictEqual({ run: 2, share: 25 });
          expect(await readStatements(db)).toHaveLength(1);
        }
      });

      expect(onPrepareFallback).not.toHaveBeenCalled();
    }
  );

  itWithBoards("passes a serialization failure on as it is, and keeps the query prepared", async ({ database }) => {
    const onPrepareFallback = vi.fn<PrepareFallbackHook>();

    await withPreparingPool({
      connection: database.connection,
      onPrepareFallback,
      run: async ({ db }) => {
        const lockOwner = async (tx: Kysely<Tables>) => prepared(ownerQuery({ db: tx, id: 1 }).forUpdate()).execute();

        const overtaken = db
          .transaction()
          .setIsolationLevel("repeatable read")
          .execute(async (tx) => {
            await ownerQuery({ db: tx, id: 1 }).execute();
            await database.db.withTables<Tables>().updateTable("boards").set({ owner: "alan" }).execute();

            return lockOwner(tx);
          });

        await expect(overtaken).rejects.toMatchObject({ code: "40001" });
        expect(await lockOwner(db)).toStrictEqual([{ owner: "alan" }]);
        expect(await readStatements(db)).toHaveLength(1);
      }
    });

    expect(onPrepareFallback).not.toHaveBeenCalled();
  });

  // Each raises the code and routine of a refusal from a statement that the query's function runs itself.
  itWithBoards.for([
    { code: "0A000", nested: "a stale statement", statement: "execute stale" },
    { code: "26000", nested: "a missing statement", statement: "execute missing" },
    { code: "42P05", nested: "a taken name", statement: "prepare stale as select 1" }
  ])("runs a marked query once when its own function fails on $nested", async ({ code, statement }, { database }) => {
    const onPrepareFallback = vi.fn<PrepareFallbackHook>();
    await sql`create sequence runs`.execute(database.db);
    // A sequence keeps its value when the statement fails, so it counts how often the function ran.
    await sql`
      create function count_and_fail() returns int language plpgsql as
      $$ begin perform nextval('runs'); execute ${sql.lit(statement)}; return 1; end $$
    `.execute(database.db);

    await withPreparingPool({
      connection: database.connection,
      onPrepareFallback,
      run: async ({ db }) => {
        await sql`prepare stale as select owner from boards`.execute(db);
        await widenOwner(database.db);

        await expect(
          prepared(db.selectNoFrom((eb) => eb.fn<number>("count_and_fail", []).as("value"))).execute()
        ).rejects.toMatchObject({ code });
        expect(await readStatements(db)).toHaveLength(1);
      }
    });

    const { rows } = await sql`select last_value::int as runs from runs`.execute(database.db);
    expect(rows).toStrictEqual([{ runs: 1 }]);
    expect(onPrepareFallback).not.toHaveBeenCalled();
  });

  itWithBoards(
    "fails a refused query of queued transaction commands, and commits none of them",
    async ({ database }) => {
      const onPrepareFallback = vi.fn<PrepareFallbackHook>();

      await withPreparingPool({
        connection: database.connection,
        onPrepareFallback,
        run: async ({ db, pool }) => {
          const { parameters, sql: text } = prepared(ownerQuery({ db, id: 1 })).compile();
          const insert = db.insertInto("boards").values({ divisor: 1, id: 4, owner: "alan" }).compile();
          const client = await pool.connect();

          try {
            await client.query(text, [...parameters]);
            await widenOwner(database.db);
            const outcomes = await Promise.allSettled([
              client.query("begin"),
              client.query(insert.sql, [...insert.parameters]),
              client.query(text, [...parameters]),
              client.query("commit")
            ]);
            const [read, commit] = outcomes.slice(2);

            expect(read).toMatchObject({ reason: { code: "0A000" }, status: "rejected" });
            expect(commit).toMatchObject({ status: "fulfilled", value: { command: "ROLLBACK" } });
          } finally {
            client.release();
          }

          expect(await ownerQuery({ db, id: 4 }).execute()).toStrictEqual([]);
          expect(onPrepareFallback).toHaveBeenCalledTimes(1);
        }
      });
    }
  );
});
