import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { findCaller } from "./callerReader";
import { createKey } from "./keyFormat";

const { plaintext: key } = createKey();

describe("findCaller", () => {
  it.each([null, "", "th_sk_short", `${key}a`, key.slice(1)])("asks the database nothing for %j", async (malformed) => {
    const { db } = createTestDb();

    expect(await findCaller({ db, key: malformed })).toBeNull();
  });
});
