// Only a server shows that each of these queries names its rows itself. In the gateway's own calls an earlier query of
// the same transaction has named the same rows, so here each one runs in a transaction that has named nothing.
import type { Kysely, Transaction } from "kysely";

import { describe, expect } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { isExpiringKey } from "../identity/isExpiringKey";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { deleteBinding } from "./bindingStore";
import { findKeyId, hasKey, revokeLockedKeys } from "./keyStore";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const NEW_OWNER = "user:new";
const scope = { id: WORKSPACE_ID, kind: "workspace" };

const seed = async (db: Kysely<unknown>) => {
  const tables = gatewayTables(db);
  const { keyHash } = createKey();
  const { id } = await tables
    .insertInto("keys")
    .values({ expires_at: new Date("2100-01-01"), key_hash: keyHash, name: "ci" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const subject = createKeySubject(id);
  await tables.insertInto("instance_owner").values({ subject }).execute();
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const role = await tables
    .insertInto("roles")
    .values({ name: "editor", scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const binding = await tables
    .insertInto("role_bindings")
    .values({ role_id: role.id, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { bindingId: binding.id, keyHash, keyId: id, subject };
};

const itWithKey = createItWithServer(({ database }) => seed(database.db));

type Fixtures = Awaited<ReturnType<typeof seed>>;

const cases: readonly {
  expected: (fixtures: Fixtures) => unknown;
  query: (args: Fixtures & { tx: Transaction<unknown> }) => Promise<unknown>;
  what: string;
}[] = [
  {
    expected: ({ keyId }) => keyId,
    query: ({ keyHash, tx }) => findKeyId({ db: tx, keyHash }),
    what: "findKeyId"
  },
  { expected: () => true, query: ({ keyId, tx }) => hasKey({ keyId, tx }), what: "hasKey" },
  { expected: () => true, query: ({ subject, tx }) => isExpiringKey({ subject, tx }), what: "isExpiringKey" },
  {
    expected: ({ keyId }) => [keyId],
    query: ({ keyId, tx }) => revokeLockedKeys({ keyIds: [keyId], tx }),
    what: "revokeLockedKeys"
  },
  {
    expected: () => ({ ok: true }),
    query: ({ bindingId, tx }) => deleteBinding({ bindingId, scope, tx }),
    what: "deleteBinding"
  },
  {
    expected: () => [INSTANCE_KIND],
    query: ({ subject, tx }) =>
      instanceOwnerStore.transferAll({ previousOwners: [subject], to: NEW_OWNER, tx, within: null }),
    what: "transferAll of the instance"
  }
];

describe("a query of the gateway in a transaction that has named nothing", () => {
  itWithKey.for(cases)("$what names the rows it works with", async ({ expected, query }, { prepared, server }) => {
    const answer = await server.db.transaction().execute((tx) => query({ ...prepared, tx }));

    expect(answer).toStrictEqual(expected(prepared));
  });
});
