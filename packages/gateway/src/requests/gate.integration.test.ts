// Only a server shows that scope ids read from the database match the ids in a resolved chain.
import { prepareStorage } from "@thresholdkit/postgres";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { ok } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { defineComposedAuthorizer } from "../authorization/authorizer";
import { workspaces } from "../composition/composition.testUtils";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { defineGate } from "./gate";

const BOUND_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const SIBLING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";

const operation = { actionClass: "read", bind: () => "bound", policy: { permission: "catalog:read" } } as const;
const openOperation = { ...operation, policy: { list: true } } as const;

const pages = defineThresholdModule({
  name: "pages",
  owners: {
    workspace: {
      ownedBy: async () => [],
      ownerOf: async () => null,
      transfer: async () => ok(),
      transferAll: async () => []
    }
  },
  scopeKinds: ["instance", "workspace"]
});

describe("defineGate against Postgres", () => {
  itWithDatabase(
    "passes a key in the workspace it is bound at, and nowhere it has no relation to",
    async ({ database: { db } }) => {
      await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null });
      const tables = gatewayTables(db);
      const bound = createKey();
      const stranger = createKey();
      const { id } = await tables
        .insertInto("keys")
        .values({ key_hash: bound.keyHash, name: "bound" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tables.insertInto("keys").values({ key_hash: stranger.keyHash, name: "stranger" }).execute();
      await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
      const role = await tables
        .insertInto("roles")
        .values({ name: "reader", predefined: false, scope_kind: "workspace" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tables.insertInto("role_permissions").values({ permission: "catalog:read", role_id: role.id }).execute();
      await tables
        .insertInto("role_bindings")
        .values({
          role_id: role.id,
          scope_id: BOUND_ID,
          scope_kind: "workspace",
          subject: createKeySubject(id)
        })
        .execute();
      const composition = { modules: [pages], structure: workspaces };
      const gate = defineGate({ authorizer: defineComposedAuthorizer({ composition, db }), composition, db });
      const call = {
        action: "pages.read",
        credential: bound.plaintext,
        now: new Date(),
        operation,
        target: `workspace:${BOUND_ID}`
      } as const;
      const forbidden = { code: "forbidden", ok: false };

      expect(await gate(call)).toMatchObject({ ok: true, principal: `key:${id}` });
      expect(await gate({ ...call, target: `workspace:${SIBLING_ID}` })).toStrictEqual(forbidden);
      expect(await gate({ ...call, operation: openOperation })).toMatchObject({ ok: true });
      expect(await gate({ ...call, credential: stranger.plaintext, operation: openOperation })).toStrictEqual(
        forbidden
      );
    }
  );
});
