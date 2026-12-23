// What bootstrapOwner refuses without the database's help. What it reads and writes is proven in the integration tests.
import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { bootstrapOwner } from "./bootstrapOwner";

const HASH_BYTES = 32;

describe("bootstrapOwner", () => {
  it("answers root_key_output_missing without a seed hash or a way to deliver", async () => {
    const { db } = createTestDb();

    expect(await bootstrapOwner({ db, deliver: null, seedKeyHash: null })).toStrictEqual({
      code: "root_key_output_missing",
      ok: false
    });
  });

  it("throws, without the value, for a seed hash of the wrong length", async () => {
    const { db, transactions } = createTestDb();
    // A hex digest passed as text bytes is the likely mistake: twice the length.
    const wrong = Buffer.from("ab".repeat(HASH_BYTES));

    const failure = bootstrapOwner({ db, deliver: null, seedKeyHash: wrong });

    await expect(failure).rejects.toThrow(/^The seed key hash must be 32 bytes, a SHA-256 digest\.$/);
    expect(transactions).toStrictEqual(["begin read committed", "rollback"]);
  });
});
