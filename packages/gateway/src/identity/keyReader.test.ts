import { expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { findActiveKey } from "./keyReader";

const keyHash = Buffer.from("hash");

it("asks for a key that is neither revoked nor expired by the database's clock", async () => {
  const { db, queries } = createTestDb({ rows: [{ subject: "key:k1" }] });

  expect(await findActiveKey({ db, keyHash })).toBe("key:k1");
  expect(queries).toStrictEqual([
    {
      parameters: ["key:", keyHash],
      sql: `select $1 || cast("id" as text) as "subject" from "gateway"."keys" where "key_hash" = $2 and "revoked_at" is null and ("expires_at" is null or "expires_at" > now())`
    }
  ]);
});

it("returns null when no key matches", async () => {
  const { db } = createTestDb();

  expect(await findActiveKey({ db, keyHash })).toBeNull();
});
