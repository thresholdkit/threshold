import { describe, expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { createScopeRoles } from "./createScopeRoles";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

const create = async (roles: Parameters<typeof createScopeRoles>[0]["roles"]) => {
  const { db, queries } = createTestDb();

  await db.transaction().execute((tx) => createScopeRoles({ roles, scope: { id: SCOPE_ID, kind: "workspace" }, tx }));

  return queries;
};

describe("createScopeRoles", () => {
  it("inserts all roles in one statement and all their permissions in another", async () => {
    const queries = await create([
      { name: "admin", permissions: ["catalog:read", "keys:manage"], scopeKind: "workspace" },
      { name: "viewer", permissions: ["catalog:read"], scopeKind: "workspace" }
    ]);
    expect(queries).toHaveLength(2);
  });

  it("inserts no permissions for roles that have none", async () => {
    expect(await create([{ name: "empty", permissions: [], scopeKind: "workspace" }])).toHaveLength(1);
  });

  it("asks the database nothing for an empty list", async () => {
    expect(await create([])).toStrictEqual([]);
  });
});
