import { expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { bindingReader } from "./bindingReader";

it("reads every binding of the subject with its scope and its role's permissions in one query", async () => {
  const { db, queries } = createTestDb({
    rows: [
      { permissions: ["catalog:migrate", "catalog:read"], scope: { kind: "instance" } },
      { permissions: [], scope: { id: "w1", kind: "workspace" } }
    ]
  });

  const boundRoles = await bindingReader.boundRolesOf({ db, subject: "user:1" });

  expect(boundRoles).toStrictEqual([
    { permissions: ["catalog:migrate", "catalog:read"], scope: { kind: "instance" } },
    { permissions: [], scope: { id: "w1", kind: "workspace" } }
  ]);
  expect(queries).toStrictEqual([
    {
      parameters: ["user:1"],
      sql: `select json_strip_nulls(json_build_object('id', "scope_id", 'kind', "scope_kind")) as "scope", array((select "gateway"."role_permissions"."permission" from "gateway"."role_permissions" where "gateway"."role_permissions"."role_id" = "gateway"."role_bindings"."role_id")) as "permissions" from "gateway"."role_bindings" where "subject" = $1`
    }
  ]);
});

it("returns nothing for a subject without bindings", async () => {
  const { db } = createTestDb();

  expect(await bindingReader.boundRolesOf({ db, subject: "user:1" })).toStrictEqual([]);
});
