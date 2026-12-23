// Mocks cannot prove that pool.end() waits on a checked-out PostgreSQL client, or that closing that client frees its
// connection for DROP DATABASE. Both cases use the real pool, so each one reaches the drop: a failing work must reject
// with its own error, and a query that settles after its client was closed must not hit pg-pool's double release.
import { sql, type Kysely } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { withTestDatabase } from "./withTestDatabase";

// Begins a transaction and never commits or rolls it back, so its connection stays checked out.
const openUnfinishedTransaction = async ({ db }: { db: Kysely<unknown> }) => {
  await db.startTransaction().execute();
};

describe("withTestDatabase with connections left checked out", () => {
  it("rejects a throwing work with its own error when a transaction is left open", async () => {
    await expect(
      withTestDatabase(async ({ db }) => {
        await openUnfinishedTransaction({ db });
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
  });

  it("rejects a passing work with the leak error when a query is still running", async () => {
    let queryOutcome: Promise<unknown> = Promise.resolve();

    await expect(
      withTestDatabase(async ({ db }) => {
        const queryStarted = new Promise<void>((started) => {
          queryOutcome = db
            .connection()
            .execute(async (connection) => {
              started();
              await sql`select pg_sleep(60)`.execute(connection);
            })
            .then(
              () => undefined,
              (error: unknown) => error
            );
        });

        await queryStarted;
        return "done";
      })
    ).rejects.toThrow("The work left 1 connection(s) checked out");

    expect(String(await queryOutcome)).not.toContain("already been released");
  });
});
