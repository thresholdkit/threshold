// Only a server shows that the roles leave with the caller's transaction and that Postgres takes the ids made here.
import { describe, expect } from "vite-plus/test";

import { accessPermissions } from "../authorization/permissions";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { array } from "../identity/expressions/array";
import { createScopeRoles } from "./createScopeRoles";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const scope = { id: SCOPE_ID, kind: "workspace" };
const roles = [{ name: "auditor", permissions: [accessPermissions.catalogRead], scopeKind: "workspace" }];

const itWithScopeKind = createItWithServer(async ({ database: { db } }) => {
  await gatewayTables(db).insertInto("scope_kinds").values({ name: "workspace" }).execute();
});

describe("createScopeRoles against Postgres", () => {
  itWithScopeKind(
    "keeps the roles of a committed transaction and none of a rolled back one",
    async ({ database: { db }, server: { db: server } }) => {
      const readOwned = () =>
        gatewayTables(db)
          .selectFrom("roles")
          .innerJoin("role_permissions", "role_permissions.role_id", "roles.id")
          .select(["name", "owner_scope_kind as ownerScopeKind", "permission"])
          .where("owner_scope_id", "=", SCOPE_ID)
          .execute();

      const rolledBack = server.transaction().execute(async (tx) => {
        await createScopeRoles({ roles, scope, tx });
        throw new Error("The scope was not created.");
      });

      await expect(rolledBack).rejects.toThrow("The scope was not created.");
      expect(await readOwned()).toStrictEqual([]);

      await server.transaction().execute((tx) => createScopeRoles({ roles, scope, tx }));

      expect(await readOwned()).toStrictEqual([
        { name: "auditor", ownerScopeKind: "workspace", permission: accessPermissions.catalogRead }
      ]);

      // Neither a role without permissions nor no role at all is an error.
      await server.transaction().execute(async (tx) => {
        await createScopeRoles({ roles: [{ name: "empty", permissions: [], scopeKind: "workspace" }], scope, tx });
        await createScopeRoles({ roles: [], scope, tx });
      });
      const owned = await gatewayTables(db)
        .selectNoFrom((eb) =>
          array(eb.selectFrom("roles").select("name").where("owner_scope_id", "=", SCOPE_ID).orderBy("name")).as(
            "names"
          )
        )
        .executeTakeFirstOrThrow();

      expect(owned).toStrictEqual({ names: ["auditor", "empty"] });
    }
  );
});
