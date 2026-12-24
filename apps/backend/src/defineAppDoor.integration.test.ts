// These prove keys, ownership and apply through the app's Door against PostgreSQL. The Door runs with a login that does
// not own the tables, as a server does; migration, bootstrap and recovery run with the owner's.
import { ENGINE_SCHEMA, catalogCommands } from "@thresholdkit/engine";
import { GATEWAY_SCHEMA, createKeySubject, bootstrapOwner, recoverOwner } from "@thresholdkit/gateway";
import { type RuntimePool, prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { assert, describe, expect } from "vite-plus/test";
import { z } from "zod";

import { composition } from "./composition";
import { defineAppDoor } from "./defineAppDoor";
import { applyRequest, createTestPool } from "./runtime.testUtils";
import { tenancy } from "./tenancy";
import { tracks } from "./tracks";

const createdKeySchema = z.object({ output: z.object({ id: z.string(), key: z.string() }) });
const listedRolesSchema = z.object({ roles: z.object({ id: z.string(), name: z.string() }).array() });

const allowed = { ok: true, result: { ok: true } } as const;

const startApp = async ({
  db,
  pool,
  server
}: {
  db: TestDatabase["db"];
  pool: RuntimePool;
  server: TestDatabase["db"];
}) => {
  const delivered: string[] = [];
  const deliver = async (key: string) => {
    delivered.push(key);
  };

  expect(await bootstrapOwner({ db, deliver, seedKeyHash: null })).toMatchObject({ ok: true, outcome: "minted" });

  const door = defineAppDoor({ db: server, pool });
  const [ownerKey = ""] = delivered;

  const act = ({ action, credential, input }: { action: string; credential: string; input: unknown }) =>
    door.act({ action, credential, input, requestId: "request", target: null });

  const createViewerKey = async () => {
    const listed = await act({ action: "roles.list", credential: ownerKey, input: {} });

    assert(listed.ok && listed.result.ok);

    const { roles } = listedRolesSchema.parse(listed.result.output);
    const created = await act({
      action: "keys.create",
      credential: ownerKey,
      input: { name: "reader", roleId: roles.find(({ name }) => name === "viewer")?.id }
    });

    return createdKeySchema.parse(created.ok && created.result).output;
  };

  // No seeded role holds `roles:manage`, so only an owner of the instance may do this.
  const createRole = ({ credential, name }: { credential: string; name: string }) =>
    act({ action: "roles.create", credential, input: { name, permissions: [], scopeKind: "instance" } });

  const readLedger = (credential: string) =>
    door.run({ command: { type: catalogCommands.ledger }, credential, requestId: "request", target: null });

  const apply = (credential: string) =>
    door.apply({
      credential,
      input: applyRequest,
      requestId: "request",
      signal: new AbortController().signal,
      target: null
    });

  return { act, apply, createRole, createViewerKey, db, ownerKey, readLedger };
};

// A migrated database, the app's Door on it and the key of the first owner. `extend`, not `createItWithServerLogin`,
// because the pool must be closed before the login is dropped.
const itWithApp = itWithDatabase.extend<{ app: Awaited<ReturnType<typeof startApp>> }>({
  app: async ({ database }, use) => {
    const prepared = await prepareStorage({
      components: tracks,
      db: database.db,
      mode: reconcileModes.apply,
      scoping: tenancy.scoping
    });

    expect(prepared.ok).toBe(true);

    await withServerLogin({
      database,
      schemas: [ENGINE_SCHEMA, GATEWAY_SCHEMA],
      work: async (server) => {
        const pool = createTestPool(server.connection);

        try {
          await use(await startApp({ db: database.db, pool, server: server.db }));
        } finally {
          await pool.end();
        }
      }
    });
  }
});

describe("the app's Door", () => {
  itWithApp("lets the first owner apply a migration and read its ledger", async ({ app }) => {
    const answer = await app.apply(app.ownerKey);

    assert(answer.ok && answer.result.ok);

    const messages = await Array.fromAsync(answer.result.messages);

    expect(messages.at(-1)).toMatchObject({ type: "done" });
    expect(await app.readLedger(app.ownerKey)).toMatchObject(allowed);
  });

  itWithApp("lets a viewer key read the ledger but not apply", async ({ app }) => {
    const viewer = await app.createViewerKey();

    expect(await app.apply(viewer.key)).toMatchObject({ code: "forbidden", ok: false });
    expect(await app.readLedger(viewer.key)).toMatchObject({ ok: true, result: { ledger: [], ok: true } });
  });

  itWithApp("does not authenticate a revoked key", async ({ app }) => {
    const viewer = await app.createViewerKey();

    expect(
      await app.act({ action: "keys.revoke", credential: app.ownerKey, input: { keyId: viewer.id } })
    ).toMatchObject(allowed);
    expect(await app.readLedger(viewer.key)).toMatchObject({ code: "unauthenticated", ok: false });
  });

  itWithApp("moves what only the owner may do with the ownership", async ({ app }) => {
    const successor = await app.createViewerKey();

    expect(
      await app.act({
        action: "ownership.transfer",
        credential: app.ownerKey,
        input: { to: createKeySubject(successor.id) }
      })
    ).toMatchObject(allowed);
    expect(await app.createRole({ credential: successor.key, name: "auditor" })).toMatchObject(allowed);
    expect(await app.createRole({ credential: app.ownerKey, name: "operator" })).toMatchObject({
      code: "forbidden",
      ok: false
    });
  });

  itWithApp("lets a recovered key in and the old owner key out", async ({ app }) => {
    const delivered: string[] = [];
    const recovered = await recoverOwner({
      composition,
      db: app.db,
      deliver: async (key) => {
        delivered.push(key);
      },
      revokeOthers: true
    });
    const [recoveryKey = ""] = delivered;

    expect(recovered.ok).toBe(true);
    expect(await app.createRole({ credential: recoveryKey, name: "auditor" })).toMatchObject(allowed);
    expect(await app.readLedger(app.ownerKey)).toMatchObject({ code: "unauthenticated", ok: false });
  });
});
