// Only a server shows that the roles leave with the caller's transaction and that Postgres takes the ids made here.
import { prepareStorage } from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createScopeRoles } from "./createScopeRoles";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const scope = { id: SCOPE_ID, kind: "workspace" };
const roles = [{ name: "auditor", permissions: ["catalog:read"], scopeKind: "workspace" }];

describe("createScopeRoles against Postgres", () => {
  it("keeps the roles of a committed transaction and none of a rolled back one", async () => {
    await withTestDatabase(async ({ db }) => {
      expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
        ok: true
      });
      await gatewayTables(db).insertInto("scope_kinds").values({ name: "workspace" }).execute();
      const readOwned = () =>
        gatewayTables(db)
          .selectFrom("roles")
          .innerJoin("role_permissions", "role_permissions.role_id", "roles.id")
          .select(["name", "owner_scope_kind as ownerScopeKind", "permission"])
          .where("owner_scope_id", "=", SCOPE_ID)
          .execute();

      const rolledBack = db.transaction().execute(async (tx) => {
        await createScopeRoles({ roles, scope, tx });
        throw new Error("The scope was not created.");
      });

      await expect(rolledBack).rejects.toThrow("The scope was not created.");
      expect(await readOwned()).toStrictEqual([]);

      await db.transaction().execute((tx) => createScopeRoles({ roles, scope, tx }));

      expect(await readOwned()).toStrictEqual([
        { name: "auditor", ownerScopeKind: "workspace", permission: "catalog:read" }
      ]);

      // Neither a role without permissions nor no role at all is an error.
      await db.transaction().execute(async (tx) => {
        await createScopeRoles({ roles: [{ name: "empty", permissions: [], scopeKind: "workspace" }], scope, tx });
        await createScopeRoles({ roles: [], scope, tx });
      });
      const names = await gatewayTables(db)
        .selectFrom("roles")
        .select("name")
        .where("owner_scope_id", "=", SCOPE_ID)
        .orderBy("name")
        .execute();

      expect(names).toStrictEqual([{ name: "auditor" }, { name: "empty" }]);
    });
  });
});
