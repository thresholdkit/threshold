// A workspace beside a sibling, a caller that owns the instance, and a role that the workspace owns.
import type { Kysely } from "kysely";
import type { z } from "zod";

import { defineEngine } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";

import { ownerStore, workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineComposition } from "../composition/defineComposition";
import { defineModule } from "../composition/defineModule";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { defineDoor } from "../requests/defineDoor";
import { accessActions } from "../testing/accessActions.testUtils";
import { insertKey } from "../testing/accessRows.testUtils";

export const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
export const atWorkspace = `workspace:${WORKSPACE_ID}`;

const pages = defineModule({
  name: "pages",
  owners: { workspace: ownerStore },
  scopeKinds: ["instance", "workspace"]
});

type TenantRef = z.output<typeof workspaceTenancy.schema>;

// No key action reaches the engine.
export const defineTestDoor = ({
  db,
  structure = workspaces
}: {
  db: Kysely<unknown>;
  structure?: typeof workspaces;
}) =>
  defineDoor({
    composition: defineComposition({ modules: [pages], structure, tenancy: workspaceTenancy }),
    db,
    ...defineEngine<TenantRef>({
      instanceGate: { tryShared: async () => true },
      storage: {
        tenantScoped: async () => {
          throw new Error("The engine is not part of this test.");
        }
      }
    })
  });

// A caller that owns the instance, and a workspace role.
const prepare = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  const tables = gatewayTables(db);
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const caller = await insertKey({ db });
  await tables.insertInto("instance_owner").values({ subject: caller.subject }).execute();
  const { id: roleId } = await tables
    .insertInto("roles")
    .values({ name: "editor", owner_scope_id: WORKSPACE_ID, owner_scope_kind: "workspace", scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();

  const door = defineTestDoor({ db: server });
  const act = ({
    action,
    credential = caller.plaintext,
    input,
    target = atWorkspace
  }: {
    action: string;
    credential?: string;
    input: unknown;
    target?: string;
  }) => door.act({ action, credential, input: async () => ok({ input }), requestId: "request", target });
  const create = (expiresAt?: string) =>
    act({ action: accessActions.keys.create.name, input: { expiresAt, name: "deploy", roleId } });
  const written = async () =>
    tables
      .selectNoFrom((eb) => [
        eb
          .selectFrom("role_bindings")
          .select((bindings) => bindings.cast<number>(bindings.fn.countAll(), "integer").as("count"))
          .$asScalar()
          .$notNull()
          .as("bindings"),
        eb
          .selectFrom("keys")
          .select((keys) => keys.cast<number>(keys.fn.countAll(), "integer").as("count"))
          .$asScalar()
          .$notNull()
          .as("keys")
      ])
      .executeTakeFirstOrThrow();

  return { act, caller, create, roleId, written };
};

export const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });
export const done = { result: { ok: true } };
// The caller's own key only.
export const nothingWritten = { bindings: 0, keys: 1 };

export const itWithKeyCaller = createItWithServer(({ database, server }) =>
  prepare({ db: database.db, server: server.db })
);

export const TARGET = { id: WORKSPACE_ID, kind: "workspace" } as const;
export const SIBLING = { id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01", kind: "workspace" } as const;
export const INSTANCE = { kind: "instance" } as const;
export const revoked = { notices: [], ok: true, result: { ok: true, output: {} } };
export const keyRevoked = { notices: [], ok: true, result: { ok: true, output: { transferred: [] } } };
