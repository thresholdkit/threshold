import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { writeTransaction } from "./writeTransaction";

describe("writeTransaction", () => {
  it("commits a success under read committed", async () => {
    const { db, transactions } = createTestDb();

    expect(await writeTransaction({ db, run: async () => ok({ id: "1" }) })).toStrictEqual({ id: "1", ok: true });
    expect(transactions).toStrictEqual(["begin read committed", "commit"]);
  });

  it("rolls back a failure and returns it", async () => {
    const { db, transactions } = createTestDb();

    expect(await writeTransaction({ db, run: async () => nook({ code: "conflict" }) })).toStrictEqual({
      code: "conflict",
      ok: false
    });
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });

  it("rolls back and rethrows what the work throws", async () => {
    const { db, transactions } = createTestDb();
    const written = writeTransaction({
      db,
      run: async () => {
        throw new Error("The connection was lost.");
      }
    });

    await expect(written).rejects.toThrow("The connection was lost.");
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });
});
