// Who works where, decided from bindings and roles as the database holds them: the scope ids read back have to match\n// the ids in a resolved chain.
import type { Kysely } from "kysely";

import { createCommands, type Nullable, ok } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { defineComposedAuthorizer } from "../authorization/authorizer";
import { accessPermissions } from "../authorization/permissions";
import { actionClasses } from "../composition/actionClasses";
import { workspaces } from "../composition/composition.testUtils";
import { defineModule } from "../composition/defineModule";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { defineGate } from "./gate";

const BOUND_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const SIBLING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";

const pageCommands = createCommands("pages", ["read"]);
const operation = {
  actionClass: actionClasses.read,
  bind: () => "bound",
  policy: { permission: accessPermissions.catalogRead }
} as const;
const openOperation = { ...operation, policy: { list: true } } as const;

type Holder = "member" | "outsider" | "stranger" | "viewer";

const pages = defineModule({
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

// A member of one workspace, a viewer of the instance, a stranger, and an outsider bound in the first workspace to a
// role that the sibling owns.
const itWithGate = createItWithServer(async ({ database: { db } }) => {
  const tables = gatewayTables(db);
  const insertKey = async (name: Holder) => {
    const { keyHash, plaintext } = createKey();
    const { id } = await tables
      .insertInto("keys")
      .values({ key_hash: keyHash, name })
      .returning("id")
      .executeTakeFirstOrThrow();

    return { plaintext, subject: createKeySubject(id) };
  };
  const insertRole = async ({ name, ownerScopeId }: { name: string; ownerScopeId: Nullable<string> }) => {
    const { id } = await tables
      .insertInto("roles")
      .values({
        name,
        owner_scope_id: ownerScopeId,
        owner_scope_kind: ownerScopeId === null ? null : "workspace",
        predefined: false,
        scope_kind: "workspace"
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    await tables
      .insertInto("role_permissions")
      .values({ permission: accessPermissions.catalogRead, role_id: id })
      .execute();

    return id;
  };

  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const keys = {
    member: await insertKey("member"),
    outsider: await insertKey("outsider"),
    stranger: await insertKey("stranger"),
    viewer: await insertKey("viewer")
  };
  const viewer = await tables
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "viewer")
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();
  const reader = await insertRole({ name: "reader", ownerScopeId: null });
  const foreign = await insertRole({ name: "foreign", ownerScopeId: SIBLING_ID });

  await tables
    .insertInto("role_bindings")
    .values([
      { role_id: reader, scope_id: BOUND_ID, scope_kind: "workspace", subject: keys.member.subject },
      { role_id: viewer.id, scope_id: null, scope_kind: "instance", subject: keys.viewer.subject },
      { role_id: foreign, scope_id: BOUND_ID, scope_kind: "workspace", subject: keys.outsider.subject }
    ])
    .execute();

  return keys;
});

const askAt = (scopeId: string) => ({ operation, target: `workspace:${scopeId}` });
const listAt = (scopeId: string) => ({ operation: openOperation, target: `workspace:${scopeId}` });

type Case = { asked: ReturnType<typeof askAt | typeof listAt>; rule: string; who: Holder };

const gateOn = (db: Kysely<unknown>) => {
  const composition = { modules: [pages], structure: workspaces };

  return defineGate({ authorizer: defineComposedAuthorizer({ composition, db }), composition, db });
};

describe("defineGate against Postgres", () => {
  itWithGate.for<Case>([
    { asked: askAt(BOUND_ID), rule: "lets a member work in its workspace", who: "member" },
    { asked: listAt(BOUND_ID), rule: "lets a member list in its workspace", who: "member" },
    { asked: askAt(SIBLING_ID), rule: "lets a viewer of the instance into any workspace", who: "viewer" }
  ])("$rule", async ({ asked, who }, { prepared, server: { db } }) => {
    const { plaintext, subject } = prepared[who];

    expect(
      await gateOn(db)({ ...asked, action: pageCommands.read, credential: plaintext, now: new Date() })
    ).toMatchObject({
      ok: true,
      principal: subject
    });
  });

  itWithGate.for<Case>([
    { asked: askAt(SIBLING_ID), rule: "keeps a member out of a sibling workspace", who: "member" },
    { asked: listAt(BOUND_ID), rule: "lets no stranger list in a workspace", who: "stranger" },
    {
      asked: askAt(BOUND_ID),
      rule: "gives nothing for a sibling's own role, even bound in the workspace",
      who: "outsider"
    }
  ])("$rule", async ({ asked, who }, { prepared, server: { db } }) => {
    const { plaintext } = prepared[who];

    expect(
      await gateOn(db)({ ...asked, action: pageCommands.read, credential: plaintext, now: new Date() })
    ).toMatchObject({
      code: "forbidden",
      ok: false
    });
  });
});
