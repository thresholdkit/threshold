// These prove keys, ownership and apply through the app's instance against PostgreSQL. The Door runs with a login that does
// not own the tables, as a server does; migration, bootstrap and recovery run with the owner's.
import { composition } from "@thresholdkit/community";
import { type EngineDB, ENGINE_SCHEMA, catalogCommands } from "@thresholdkit/engine";
import { GATEWAY_SCHEMA, createKeySubject, bootstrapOwner, recoverOwner } from "@thresholdkit/gateway";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable, ok } from "@thresholdkit/utilities";
import { assert, describe, expect } from "vite-plus/test";
import { z } from "zod";

import { agreedBy, applyRequest, dryRunOf, startTestThreshold } from "./runtime.testUtils";

const { tenancy, tracks } = composition;
const createdKeySchema = z.object({ output: z.object({ id: z.string(), key: z.string() }) });
const listedRolesSchema = z.object({ roles: z.object({ id: z.string(), name: z.string() }).array() });

const allowed = { ok: true, result: { ok: true } } as const;
const listedBindingsSchema = z.object({ bindings: z.object({ id: z.string(), subject: z.string() }).array() });
const DAY_MS = 86_400_000;

const startApp = async ({
  db,
  door
}: {
  db: TestDatabase["db"];
  door: Awaited<ReturnType<typeof startTestThreshold>>;
}) => {
  const delivered: string[] = [];
  const deliver = async (key: string) => {
    delivered.push(key);

    return ok();
  };

  expect(await bootstrapOwner({ db, deliver, seedKeyHash: null })).toMatchObject({ ok: true, outcome: "minted" });

  const [ownerKey = ""] = delivered;

  const act = ({ action, credential, input }: { action: string; credential: string; input: unknown }) =>
    door.act({ action, credential, input: async () => ({ input, ok: true }), requestId: "request", target: null });

  const createViewerKey = async () => {
    const listed = await act({ action: composition.access.roles.list.name, credential: ownerKey, input: {} });

    assert(listed.ok && listed.result.ok);

    const { roles } = listedRolesSchema.parse(listed.result.output);
    const created = await act({
      action: composition.access.keys.create.name,
      credential: ownerKey,
      input: { name: "reader", roleId: roles.find(({ name }) => name === "viewer")?.id }
    });

    return createdKeySchema.parse(created.ok && created.result).output;
  };

  // No seeded role holds `roles:manage`, so only an owner of the instance may do this.
  const createRole = ({ credential, name }: { credential: string; name: string }) =>
    act({
      action: composition.access.roles.create.name,
      credential,
      input: { name, permissions: [], scopeKind: "instance" }
    });

  const readLedger = (credential: string) =>
    door.run({
      action: catalogCommands.ledger,
      credential,
      input: async () => ({ input: {}, ok: true }),
      requestId: "request",
      target: null
    });

  const sendApply = ({ credential, input }: { credential: string; input: unknown }) =>
    door.apply({
      credential,
      input: async () => ({ input, ok: true }),
      requestId: "request",
      signal: new AbortController().signal,
      target: null
    });

  // The dry run and then the execution. Where the Door refuses the dry run, its answer.
  const apply = async (credential: string) => {
    const checked = await sendApply({ credential, input: dryRunOf(applyRequest) });

    if (!checked.ok || !checked.result.ok) {
      return checked;
    }

    const answers = await Array.fromAsync(checked.result.messages);
    const agreed = agreedBy({ answers, request: applyRequest });

    assert(agreed);

    return sendApply({ credential, input: agreed });
  };

  const readCatalog = ({ credential, version }: { credential: string; version: Nullable<number> }) =>
    door.run({
      action: catalogCommands.read,
      credential,
      input: async () => ({ input: { version }, ok: true }),
      requestId: "request",
      target: null
    });

  return { act, apply, createRole, createViewerKey, db, ownerKey, readCatalog, readLedger };
};

type App = Awaited<ReturnType<typeof startApp>>;

// Starts the apply and reads it to the end. The transaction begins with the first read, not with the Door's answer.
const startApply = async ({ app, credential }: { app: App; credential: string }) => {
  const answer = await app.apply(credential);

  assert(answer.ok && answer.result.ok);

  return answer.result.messages;
};

const listedRoleNames = async ({ app, credential }: { app: App; credential: string }) => {
  const answer = await app.act({ action: composition.access.roles.list.name, credential, input: {} });

  assert(answer.ok && answer.result.ok);

  return listedRolesSchema
    .parse(answer.result.output)
    .roles.map(({ name }) => name)
    .toSorted();
};

const revokeBindingsOf = async ({ app, keyId }: { app: App; keyId: string }) => {
  const answer = await app.act({ action: composition.access.bindings.list.name, credential: app.ownerKey, input: {} });

  assert(answer.ok && answer.result.ok);

  const binding = listedBindingsSchema
    .parse(answer.result.output)
    .bindings.find(({ subject }) => subject === createKeySubject(keyId));

  expect(
    await app.act({
      action: composition.access.bindings.revoke.name,
      credential: app.ownerKey,
      input: { bindingId: binding?.id }
    })
  ).toMatchObject(allowed);
};

const catalogVersions = (db: TestDatabase["db"]) =>
  db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().selectFrom("catalog_versions").select("version").execute();

// Each takes away what let the owner's key apply.
const waysToLoseAccess = [
  {
    lose: async (app: App) => {
      await app.db
        .withSchema(GATEWAY_SCHEMA)
        .withTables<{ keys: { revoked_at: Nullable<Date> } }>()
        .updateTable("keys")
        .set({ revoked_at: new Date() })
        .execute();
    },
    what: "the key is revoked"
  },
  {
    lose: async (app: App) => {
      await app.db
        .withSchema(GATEWAY_SCHEMA)
        .withTables<{ keys: { expires_at: Nullable<Date> } }>()
        .updateTable("keys")
        .set({ expires_at: new Date(Date.now() - DAY_MS) })
        .execute();
    },
    what: "the key expires"
  },
  {
    lose: async (app: App) => {
      const successor = await app.createViewerKey();

      expect(
        await app.act({
          action: composition.access.ownership.transfer.name,
          credential: app.ownerKey,
          input: { to: createKeySubject(successor.id) }
        })
      ).toMatchObject(allowed);
    },
    what: "the instance is handed on"
  }
];

// A migrated database, the app's instance on it and the key of the first owner. `extend`, not
// `createItWithServerLogin`, because the instance must be closed before the login is dropped.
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
        const door = await startTestThreshold(server.connection);

        try {
          await use(await startApp({ db: database.db, door }));
        } finally {
          await door.close();
        }
      }
    });
  }
});

describe("the app's instance", () => {
  itWithApp("lets the first owner apply a migration and read its ledger", async ({ app }) => {
    const answer = await app.apply(app.ownerKey);

    assert(answer.ok && answer.result.ok);

    const messages = await Array.fromAsync(answer.result.messages);

    expect(messages.at(-1)).toMatchObject({ type: "done" });
    expect(await app.readLedger(app.ownerKey)).toMatchObject({
      ok: true,
      result: {
        ledger: [{ catalogVersion: 1, checksum: applyRequest.files[0].checksum, name: "001-first" }],
        ok: true
      }
    });
  });

  itWithApp("lets a viewer key read the ledger but not apply", async ({ app }) => {
    const viewer = await app.createViewerKey();

    expect(await app.apply(viewer.key)).toMatchObject({ code: "forbidden", ok: false });
    expect(await app.readLedger(viewer.key)).toMatchObject({ ok: true, result: { ledger: [], ok: true } });
  });

  itWithApp("does not authenticate a revoked key", async ({ app }) => {
    const viewer = await app.createViewerKey();

    expect(
      await app.act({
        action: composition.access.keys.revoke.name,
        credential: app.ownerKey,
        input: { keyId: viewer.id }
      })
    ).toMatchObject(allowed);
    expect(await app.readLedger(viewer.key)).toMatchObject({ code: "unauthenticated", ok: false });
  });

  itWithApp("moves what only the owner may do with the ownership", async ({ app }) => {
    const successor = await app.createViewerKey();

    expect(
      await app.act({
        action: composition.access.ownership.transfer.name,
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

        return ok();
      },
      revokeOthers: true
    });
    const [recoveryKey = ""] = delivered;

    expect(recovered.ok).toBe(true);
    expect(await app.createRole({ credential: recoveryKey, name: "auditor" })).toMatchObject(allowed);
    expect(await app.readLedger(app.ownerKey)).toMatchObject({ code: "unauthenticated", ok: false });
  });

  itWithApp.for(waysToLoseAccess)(
    "rolls back an apply when $what before the commit, and lets the next one in",
    async ({ lose }, { app }) => {
      const messages = await startApply({ app, credential: app.ownerKey });

      await lose(app);

      const rolledBack = await Array.fromAsync(messages);

      expect(rolledBack.at(-1)).toMatchObject({ code: "unauthorized", type: "error" });
      expect(await catalogVersions(app.db)).toStrictEqual([]);

      const delivered: string[] = [];
      const recovered = await recoverOwner({
        composition,
        db: app.db,
        deliver: async (key) => {
          delivered.push(key);

          return ok();
        },
        revokeOthers: false
      });
      const [nextKey = ""] = delivered;

      expect(recovered.ok).toBe(true);
      const next = await Array.fromAsync(await startApply({ app, credential: nextKey }));
      expect(next.at(-1)).toMatchObject({ type: "done" });
    }
  );

  itWithApp("shows a viewer the instance's roles, and nothing once its role is taken away", async ({ app }) => {
    const viewer = await app.createViewerKey();

    expect(await listedRoleNames({ app, credential: viewer.key })).toStrictEqual(["admin", "migrator", "viewer"]);

    await revokeBindingsOf({ app, keyId: viewer.id });

    expect(await listedRoleNames({ app, credential: viewer.key })).toStrictEqual([]);
    expect(await app.readLedger(viewer.key)).toMatchObject({ code: "forbidden", ok: false });
  });

  itWithApp("lets a viewer read the catalog at its head and at an applied version", async ({ app }) => {
    const viewer = await app.createViewerKey();
    const read = (version: Nullable<number>) => app.readCatalog({ credential: viewer.key, version });

    expect(await read(null)).toMatchObject({ result: { catalog: { version: null }, ok: true } });

    await Array.fromAsync(await startApply({ app, credential: app.ownerKey }));

    expect(await read(null)).toMatchObject({ result: { catalog: { version: 1 }, ok: true } });
    expect(await read(1)).toMatchObject({ result: { catalog: { version: 1 }, ok: true } });
    expect(await read(2)).toMatchObject({ result: { code: "version_not_found", ok: false } });
  });
});
