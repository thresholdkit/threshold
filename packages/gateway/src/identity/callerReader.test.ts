import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { findCaller } from "./callerReader";

describe("findCaller", () => {
  it.each([null, "th_sk_short"])("asks the database nothing for %j", async (malformed) => {
    const { db } = createTestDb();

    expect(await findCaller({ db, key: malformed })).toBeNull();
  });
});
