import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { findCaller } from "./callerReader";
import { createKey, hashKey } from "./keyFormat";

const { plaintext: key } = createKey();

describe("findCaller", () => {
  it("reads the live key, its bindings with their role owners and instance ownership in one statement, on the database's clock", async () => {
    const caller = {
      boundRoles: [{ ownerScopeId: null, permissions: ["catalog:read"], scope: { kind: "instance" } }],
      ownsInstance: false,
      subject: "key:k1"
    };
    const { db, queries } = createTestDb({ rows: [caller] });

    expect(await findCaller({ db, key })).toStrictEqual(caller);
    expect(queries).toStrictEqual([
      {
        parameters: ["key:", hashKey(key)],
        sql: `select "caller"."subject", (select coalesce(json_agg(agg), '[]') from (select json_strip_nulls(json_build_object('id', "gateway"."role_bindings"."scope_id", 'kind', "gateway"."role_bindings"."scope_kind")) as "scope", array((select "gateway"."role_permissions"."permission" from "gateway"."role_permissions" where "gateway"."role_permissions"."role_id" = "gateway"."role_bindings"."role_id")) as "permissions", "gateway"."roles"."owner_scope_id" as "ownerScopeId" from "gateway"."role_bindings" inner join "gateway"."roles" on "gateway"."roles"."id" = "gateway"."role_bindings"."role_id" where "gateway"."role_bindings"."subject" = "caller"."subject") as agg) as "boundRoles", exists (select "gateway"."instance_owner"."subject" from "gateway"."instance_owner" where "gateway"."instance_owner"."subject" = "caller"."subject") as "ownsInstance" from (select $1 || cast("id" as text) as "subject" from "gateway"."keys" where "key_hash" = $2 and "revoked_at" is null and ("expires_at" is null or "expires_at" > now())) as "caller"`
      }
    ]);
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
