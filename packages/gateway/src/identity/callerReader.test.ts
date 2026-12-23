import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { findCaller } from "./callerReader";
import { createKey, hashKey } from "./keyFormat";

const { plaintext: key } = createKey();

describe("findCaller", () => {
  it("reads everything about the caller in one statement", async () => {
    const caller = {
      boundRoles: [{ ownerScope: null, permissions: ["catalog:read"], scope: { kind: "instance" } }],
      ownsInstance: false,
      subject: "key:k1"
    };
    const { db, queries } = createTestDb({ rows: [caller] });

    expect(await findCaller({ db, key })).toStrictEqual(caller);
    // The key is looked up by its hash, never its plaintext.
    expect(queries.map(({ parameters }) => parameters)).toStrictEqual([["key:", hashKey(key)]]);
  });

  it("returns null when no live key matches", async () => {
    const { db } = createTestDb();

    expect(await findCaller({ db, key })).toBeNull();
  });

  it.each([null, "", "th_sk_short", `${key}a`, key.slice(1)])("asks the database nothing for %j", async (malformed) => {
    const { db, queries } = createTestDb();

    expect(await findCaller({ db, key: malformed })).toBeNull();
    expect(queries).toStrictEqual([]);
  });
});
