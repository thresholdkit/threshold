import type { Kysely } from "kysely";

import { prepareStorage } from "@thresholdkit/postgres";
// Only a server shows that the one query's JSON and array come back as the types declare, and that a workspace
// binding whose role holds no permission reads as an empty array.
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { bindingReader } from "./bindingReader";

const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const SUBJECT = "user:1";

const seedBindings = async (db: Kysely<unknown>) => {
  const tables = gatewayTables(db);
  const admin = await tables
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "admin")
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();

  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const empty = await tables
    .insertInto("roles")
    .values({ name: "empty", predefined: false, scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();

  await tables
    .insertInto("role_bindings")
    .values([
      { role_id: admin.id, scope_id: null, scope_kind: "instance", subject: SUBJECT },
      { role_id: empty.id, scope_id: SCOPE_ID, scope_kind: "workspace", subject: SUBJECT }
    ])
    .execute();
};

describe("bindingReader against Postgres", () => {
  it("reads the instance binding with its permissions and the workspace binding with none", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null });
      await seedBindings(db);

      const boundRoles = await bindingReader.boundRolesOf({ db, subject: SUBJECT });

      expect(boundRoles).toHaveLength(2);
      expect(boundRoles).toContainEqual({
        permissions: ["bindings:manage", "catalog:migrate", "catalog:read", "keys:manage"],
        scope: { kind: "instance" }
      });
      expect(boundRoles).toContainEqual({ permissions: [], scope: { id: SCOPE_ID, kind: "workspace" } });
    });
  });
});
