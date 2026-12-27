// The Community Edition's routes over its own composition and instance, against PostgreSQL, with a real key.
import { composition } from "@thresholdkit/community";
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { createApp, type App } from "@thresholdkit/server";
import { type Nullable } from "@thresholdkit/utilities";
import { sql } from "kysely";
import { assert, describe, expect, type Mock, vi } from "vite-plus/test";
import { z } from "zod";

import { itWithOwnedInstance, transactionsOf } from "./database.testUtils";
import { applyRequest, startTestThreshold } from "./runtime.testUtils";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

// One byte more than the 1 MiB of an apply.
const OVER_APPLY_LIMIT = 1_048_577;
const statuses = {
  badRequest: 400,
  conflict: 409,
  contentTooLarge: 413,
  forbidden: 403,
  notFound: 404,
  ok: 200,
  unauthorized: 401
} as const;

const [file] = applyRequest.files;
const FIRST_NAME = file.migration;
const SECOND_NAME = "002-second";
const EARLIER_NAME = "000-earlier";
const emptyCatalog = { grants: {}, limits: {}, namespaces: {}, plans: {} };

const requestOf = ({
  checksum = file.checksum,
  expectedHeadVersion = null,
  migration = FIRST_NAME
}: { checksum?: string; expectedHeadVersion?: Nullable<number>; migration?: string } = {}) => ({
  ...applyRequest,
  expectedHeadVersion,
  files: [{ ...file, checksum, migration }]
});

const ready = { headVersion: null, type: "ready" };
const result = { id: 1, type: "result", warnings: [] };
const done = { after: 1, before: null, status: "success", type: "done", warnings: [] };

const linesOf = (text: string) => text.split("\n").flatMap((line) => (line ? [JSON.parse(line) as unknown] : []));

// The next part of a streamed answer as text, or null at its end.
const chunkOf = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
  const { value } = await reader.read();

  return value === undefined ? null : new TextDecoder().decode(value);
};

// The messages of an apply's answer one at a time, or null at its end. A part may hold some of a line, or several lines.
const messagesOf = (reader: ReadableStreamDefaultReader<Uint8Array>) => {
  let unread = "";
  const next = async (): Promise<unknown> => {
    const end = unread.indexOf("\n");

    if (end !== -1) {
      const line = unread.slice(0, end);
      unread = unread.slice(end + 1);

      return JSON.parse(line);
    }

    const chunk = await chunkOf(reader);

    if (chunk === null) {
      return null;
    }

    unread += chunk;

    return next();
  };

  return next;
};

const text = z.string();
const named = z.object({ id: text, name: text });
const createdSchema = z.object({ id: text });
const createdKeySchema = z.object({ id: text, key: text });
const listedRoles = named.array();
const listedKeys = named.array();
const listedRolesSchema = z.object({ roles: listedRoles });
const listedKeysSchema = z.object({ keys: listedKeys });
const listedBinding = z.object({ id: text, roleId: text });
const listedBindings = listedBinding.array();
const listedBindingsSchema = z.object({ bindings: listedBindings });

// The first owner's key and a way to send what an HTTP client sends.
const startClient = async ({ app, ownerKey }: { app: App; ownerKey: string }) => {
  const send = async ({
    body,
    key = ownerKey,
    method = "GET",
    path,
    signal,
    target
  }: {
    body?: unknown;
    key?: Nullable<string>;
    method?: string;
    path: string;
    signal?: AbortSignal;
    target?: string;
  }) =>
    app.request(path, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key === null ? {} : { Authorization: `Bearer ${key}` }),
        ...(target === undefined ? {} : { "Threshold-Target": target })
      },
      method,
      signal
    });

  const apply = ({ body = requestOf(), key, signal }: { body?: unknown; key?: string; signal?: AbortSignal } = {}) =>
    send({ body, key, method: "POST", path: "/threshold/v1/catalog/apply", signal });

  const applied = async (body?: unknown) => {
    const response = await apply({ body });

    expect(response.status).toBe(statuses.ok);

    return linesOf(await response.text());
  };

  const ledger = async () => {
    const response = await send({ path: "/threshold/v1/catalog/ledger" });

    return response.json();
  };

  const createRole = async (name: string) => {
    const response = await send({
      body: { name, permissions: [], scopeKind: "instance" },
      method: "POST",
      path: "/threshold/v1/roles"
    });

    expect(response.status).toBe(statuses.ok);

    return createdSchema.parse(await response.json()).id;
  };

  const createKey = async (roleId: string) => {
    const response = await send({ body: { name: "reader", roleId }, method: "POST", path: "/threshold/v1/keys" });

    expect(response.status).toBe(statuses.ok);

    return createdKeySchema.parse(await response.json());
  };

  const roleNamed = async (name: string) => {
    const response = await send({ path: "/threshold/v1/roles" });
    const { roles } = listedRolesSchema.parse(await response.json());
    const found = roles.find((role) => role.name === name);

    assert(found);

    return found.id;
  };

  return { app, applied, apply, createKey, createRole, ledger, roleNamed, send };
};

// A migrated database, the app's HTTP routes on it and the key of the first owner. `extend`, not
// `createItWithServerLogin`, because the instance must be closed before the login is dropped.
type Client = Awaited<ReturnType<typeof startClient>> & {
  // A test that expects a failure checks it and then clears it.
  onError: Mock;
  transactions: () => ReturnType<typeof transactionsOf>;
};

const itWithClient = itWithOwnedInstance.extend<{ client: Client }>({
  client: async ({ database, instance: { connection, ownerKey } }, use) => {
    const threshold = await startTestThreshold(connection);
    const onError = vi.fn();

    try {
      const client = await startClient({ app: createApp({ onError, threshold }), ownerKey });
      const transactions = () => transactionsOf({ db: database.db, user: connection.user });

      await use({ ...client, onError, transactions });

      expect(onError).not.toHaveBeenCalled();
    } finally {
      await threshold.close();
    }
  }
});

describe("the app's routes", () => {
  itWithClient("creates a role and a key with it, lists them and takes them away again", async ({ client }) => {
    const roleId = await client.createRole("auditor");
    const created = await client.createKey(roleId);

    const listed = await client.send({ path: "/threshold/v1/keys" });

    expect(listed.status).toBe(statuses.ok);
    expect(listedKeysSchema.parse(await listed.json()).keys.map(({ id }) => id)).toContain(created.id);

    const revoked = await client.send({
      body: { keyId: created.id },
      method: "POST",
      path: "/threshold/v1/keys/revoke"
    });

    expect(revoked.status).toBe(statuses.ok);
    expect(await revoked.json()).toStrictEqual({ transferred: [] });

    const bindings = await client.send({ path: "/threshold/v1/bindings" });
    const binding = listedBindingsSchema.parse(await bindings.json()).bindings.find((entry) => entry.roleId === roleId);
    const unbound = await client.send({ method: "DELETE", path: `/threshold/v1/bindings/${binding?.id}` });

    expect(unbound.status).toBe(statuses.ok);

    const deleted = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${roleId}` });

    expect(deleted.status).toBe(statuses.ok);
  });

  itWithClient("answers 409 to deleting a role that a key still has", async ({ client }) => {
    const roleId = await client.createRole("auditor");
    await client.createKey(roleId);

    const response = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${roleId}` });

    expect(response.status).toBe(statuses.conflict);
    expect(await response.json()).toMatchObject({
      code: "role_in_use",
      message: "The role is still assigned. Remove its assignments first."
    });
  });

  itWithClient("answers 401 to a key that was revoked", async ({ client }) => {
    const created = await client.createKey(await client.roleNamed("viewer"));
    await client.send({ body: { keyId: created.id }, method: "POST", path: "/threshold/v1/keys/revoke" });

    const response = await client.send({ key: created.key, path: "/threshold/v1/roles" });

    expect(response.status).toBe(statuses.unauthorized);
    expect(await response.json()).toMatchObject({
      code: "unauthenticated",
      message: "The request has no valid API key."
    });
  });

  itWithClient("answers 403 to a key without the permission", async ({ client }) => {
    const viewer = await client.createKey(await client.roleNamed("viewer"));

    const response = await client.send({
      body: { name: "auditor", permissions: [], scopeKind: "instance" },
      key: viewer.key,
      method: "POST",
      path: "/threshold/v1/roles"
    });

    expect(response.status).toBe(statuses.forbidden);
    expect(await response.json()).toMatchObject({ code: "forbidden" });
  });

  itWithClient("answers 404 to a role that does not exist", async ({ client }) => {
    const response = await client.send({ method: "DELETE", path: `/threshold/v1/roles/${UNKNOWN_ID}` });

    expect(response.status).toBe(statuses.notFound);
    expect(await response.json()).toMatchObject({ code: "role_not_found", message: "There is no such role here." });
  });

  itWithClient("answers 400 with the refused field of an action's input", async ({ client }) => {
    const response = await client.send({ method: "DELETE", path: "/threshold/v1/roles/not-an-id" });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["roleId"]] });
  });

  itWithClient.for([
    { code: "target_invalid", status: statuses.badRequest, target: "nonsense" },
    { code: "target_invalid", status: statuses.badRequest, target: "instance, instance" },
    { code: "target_invalid", status: statuses.badRequest, target: "" },
    { code: "scope_unavailable", status: statuses.notFound, target: "board:b1" }
  ])("answers $status to the target $target, never the default scope", async ({ code, status, target }, { client }) => {
    const response = await client.send({ path: "/threshold/v1/roles", target });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
  });

  itWithClient.for([
    { key: null, what: "no key" },
    { key: "th_sk_unknown", what: "an unknown key" }
  ])("answers 401 to $what before it judges the target or reads the body", async ({ key }, { client }) => {
    const pull = vi.fn();
    const request = new Request("http://localhost/threshold/v1/roles?extra=1", {
      body: new ReadableStream({ pull }, { highWaterMark: 0 }),
      duplex: "half",
      headers: {
        "Content-Type": "text/plain",
        "Threshold-Target": "nonsense",
        ...(key === null ? {} : { Authorization: `Bearer ${key}` })
      },
      method: "POST"
    });

    const response = await client.app.request(request);

    expect(response.status).toBe(statuses.unauthorized);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(pull).not.toHaveBeenCalled();
  });

  itWithClient.for(composition.rootApi.getRoutes())(
    "answers 401 to $method $path without a key",
    async (route, { client }) => {
      const response = await client.send({
        key: null,
        method: route.method,
        path: route.path.replaceAll(/:[A-Za-z0-9]+/gu, UNKNOWN_ID)
      });

      expect(response.status).toBe(statuses.unauthorized);
    }
  );
});

describe("the app's catalog routes", () => {
  itWithClient("reads the catalog before and after an apply, at its head and at a version", async ({ client }) => {
    const read = async (path: string) => {
      const response = await client.send({ path });

      return response.json();
    };

    expect(await read("/threshold/v1/catalog")).toStrictEqual({ ...emptyCatalog, version: null });

    await client.applied();

    expect(await read("/threshold/v1/catalog")).toStrictEqual({ ...emptyCatalog, version: 1 });
    expect(await read("/threshold/v1/catalog?version=1")).toStrictEqual({ ...emptyCatalog, version: 1 });
  });

  itWithClient("answers 404 to a catalog version that does not exist", async ({ client }) => {
    const response = await client.send({ path: "/threshold/v1/catalog?version=7" });

    expect(response.status).toBe(statuses.notFound);
    expect(await response.json()).toMatchObject({
      code: "version_not_found",
      message: "The catalog has no such version."
    });
  });

  itWithClient("applies a migration line by line and records it in the ledger", async ({ client }) => {
    const response = await client.apply();

    expect(response.status).toBe(statuses.ok);
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(linesOf(await response.text())).toMatchObject([ready, result, done]);
    expect(await client.ledger()).toStrictEqual([{ catalogVersion: 1, checksum: file.checksum, name: FIRST_NAME }]);
  });

  itWithClient("answers a dry run like an apply and keeps nothing", async ({ client }) => {
    expect(await client.applied({ ...requestOf(), dryRun: true })).toMatchObject([ready, result, done]);
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient.for([
    {
      code: "checksumMismatch",
      next: requestOf({ checksum: "b".repeat(file.checksum.length), expectedHeadVersion: 1 }),
      what: "an applied migration with other contents"
    },
    { code: "alreadyApplied", next: requestOf({ expectedHeadVersion: 1 }), what: "a migration applied before" },
    {
      code: "outOfOrder",
      next: requestOf({ expectedHeadVersion: 1, migration: EARLIER_NAME }),
      what: "a migration that sorts before the applied one"
    },
    { code: "headMismatch", next: requestOf({ migration: SECOND_NAME }), what: "an outdated expected head" }
  ])("answers $code in the stream to $what", async ({ code, next }, { client }) => {
    await client.applied();

    expect(await client.applied(next)).toMatchObject([{ code, type: "error" }]);
    expect(await client.ledger()).toHaveLength(1);
  });

  itWithClient("answers 403 to a key that may not migrate", async ({ client }) => {
    const viewer = await client.createKey(await client.roleNamed("viewer"));
    const response = await client.apply({ key: viewer.key });

    expect(response.status).toBe(statuses.forbidden);
    expect(await response.json()).toMatchObject({ code: "forbidden" });
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient("answers 401 to an apply without a key and does not read it", async ({ client }) => {
    const pull = vi.fn();
    const response = await client.app.request(
      new Request("http://localhost/threshold/v1/catalog/apply", {
        body: new ReadableStream({ pull }, { highWaterMark: 0 }),
        duplex: "half",
        method: "POST"
      })
    );

    expect(response.status).toBe(statuses.unauthorized);
    expect(pull).not.toHaveBeenCalled();
  });

  itWithClient.for([
    { dryRun: false, what: "an apply" },
    { dryRun: true, what: "a dry run" }
  ])(
    "answers only unauthorized to $what whose key is revoked while its body arrives",
    async ({ dryRun }, { client }) => {
      const migrator = await client.createKey(await client.roleNamed("migrator"));
      // Pulled only once the app reads the body, so the key has been accepted by then.
      const body = new ReadableStream(
        {
          pull: async (controller) => {
            await client.send({ body: { keyId: migrator.id }, method: "POST", path: "/threshold/v1/keys/revoke" });
            const request = JSON.stringify({ ...requestOf(), dryRun });
            controller.enqueue(new TextEncoder().encode(request));
            controller.close();
          }
        },
        { highWaterMark: 0 }
      );
      const response = await client.app.request(
        new Request("http://localhost/threshold/v1/catalog/apply", {
          body,
          duplex: "half",
          headers: { Authorization: `Bearer ${migrator.key}`, "Content-Type": "application/json" },
          method: "POST"
        })
      );

      expect(response.status).toBe(statuses.ok);
      expect(linesOf(await response.text())).toMatchObject([{ code: "unauthorized", type: "error" }]);
      expect(await client.ledger()).toStrictEqual([]);
    }
  );

  itWithClient("answers 400 with the refused field to a malformed request", async ({ client }) => {
    const response = await client.apply({ body: { ...requestOf(), dryRun: "yes" } });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["dryRun"]] });
  });

  itWithClient("answers 413 to a request over the limit", async ({ client }) => {
    const response = await client.apply({ body: requestOf({ migration: "a".repeat(OVER_APPLY_LIMIT) }) });

    expect(response.status).toBe(statuses.contentTooLarge);
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient.for([
    {
      leave: async ({ abort }: Leaving) => abort.abort(),
      what: "aborts the request"
    },
    {
      leave: async ({ reader }: Leaving) => reader.cancel(),
      what: "cancels the response"
    }
  ])(
    "rolls back an apply whose client $what before the commit, and lets the next one in",
    async ({ leave }, { client, database }) => {
      // Takes the version that the apply will write, so that the apply waits in its transaction until the rollback.
      const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
      try {
        await holder
          .insertInto("catalog_versions")
          .values({ checksum: file.checksum, migration_name: "held", version: 1 })
          .execute();
        const abort = new AbortController();
        const response = await client.apply({ signal: abort.signal });

        assert(response.body);

        const reader = response.body.getReader();
        // The apply starts with the first read. The read fails or ends once the client has left.
        const first = chunkOf(reader).catch(() => null);

        await vi.waitFor(async () => expect(await client.transactions()).toContainEqual({ waitEventType: "Lock" }));
        await leave({ abort, reader });
        await holder.rollback().execute();

        expect(await first).toBeNull();
        await vi.waitFor(async () => expect(await client.transactions()).toStrictEqual([]));
        expect(await client.ledger()).toStrictEqual([]);
        expect(await client.applied()).toMatchObject([ready, result, done]);
      } finally {
        // A failed test must not leave the transaction open: the database could not be dropped.
        if (!holder.isRolledBack) {
          await holder.rollback().execute();
        }
      }
    }
  );

  itWithClient(
    "tells onError of a failed apply at once, also to a client that reads no further",
    async ({ client, database }) => {
      const ledger = sql.table(`${ENGINE_SCHEMA}.catalog_versions`);
      const refuse = sql.id(ENGINE_SCHEMA, "refuse_at_commit");
      // Deferred, so that every line before the commit is made and only the commit fails.
      await sql`create function ${refuse}() returns trigger language plpgsql as $$ begin raise exception 'refused at commit'; end $$`.execute(
        database.db
      );
      await sql`create constraint trigger refuse_at_commit after insert on ${ledger} deferrable initially deferred for each row execute function ${refuse}()`.execute(
        database.db
      );
      const response = await client.apply();

      assert(response.body);

      const reader = response.body.getReader();
      const next = messagesOf(reader);

      expect(await next()).toStrictEqual(ready);

      // Nothing more is read, and the failure is reported.
      await vi.waitFor(() => expect(client.onError).toHaveBeenCalledOnce());
      expect(client.onError).toHaveBeenCalledWith({
        error: expect.objectContaining({ message: "refused at commit" }),
        requestId: response.headers.get("Threshold-Request-Id")
      });

      expect(await next()).toStrictEqual(result);
      expect(await next()).toMatchObject({ code: "internalError", type: "error" });
      await expect(next()).rejects.toThrow("The apply was cut off");
      expect(client.onError).toHaveBeenCalledOnce();
      expect(await client.ledger()).toStrictEqual([]);
      client.onError.mockClear();
    }
  );

  itWithClient("refuses a dry run of two files as a whole, after the done of the first", async ({ client }) => {
    const files = [...requestOf({ migration: SECOND_NAME }).files, ...requestOf({ migration: EARLIER_NAME }).files];

    expect(await client.applied({ ...requestOf(), dryRun: true, files })).toMatchObject([
      ready,
      result,
      done,
      { code: "outOfOrder", type: "error" }
    ]);
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient("does not hold the transaction of an apply for a client that reads slowly", async ({ client }) => {
    const response = await client.apply();

    assert(response.body);

    const next = messagesOf(response.body.getReader());

    expect(await next()).toStrictEqual(ready);

    // The rest is not read yet, and the apply commits.
    await vi.waitFor(async () => expect(await client.ledger()).toHaveLength(1));

    expect(await client.applied(requestOf({ expectedHeadVersion: 1, migration: SECOND_NAME }))).toMatchObject([
      { headVersion: 1, type: "ready" },
      result,
      { after: 2, type: "done" }
    ]);
    await client.createRole("auditor");
    expect(await next()).toStrictEqual(result);
    expect(await next()).toMatchObject(done);
    expect(await next()).toBeNull();
  });
});

type Leaving = { abort: AbortController; reader: ReadableStreamDefaultReader<Uint8Array> };
