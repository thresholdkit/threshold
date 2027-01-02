// The Community Edition's routes over its own composition and instance, against PostgreSQL, with a real key.
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { bodyLimits } from "@thresholdkit/server";
import { type Nullable } from "@thresholdkit/utilities";
import { sql } from "kysely";
import { assert, describe, expect, vi } from "vite-plus/test";
import { z } from "zod";

import { type ApiClient, itWithApi, linesOf } from "./apiClient.testUtils";
import { transactionsOf } from "./database.testUtils";
import { agreeOn, applyRequest, applyRequestOf, createGrantOps, dryRunOf } from "./runtime.testUtils";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

const statuses = {
  badRequest: 400,
  conflict: 409,
  contentTooLarge: 413,
  notFound: 404,
  ok: 200,
  unauthorized: 401
} as const;

const [file] = applyRequest.files;
const FIRST_NAME = file.migration;
const SECOND_NAME = "002-second";
const EARLIER_NAME = "000-earlier";
const emptyCatalog = { grants: {}, limits: {}, namespaces: {}, plans: {} };

const requestOf = async ({
  checksum = file.checksum,
  expectedHeadVersion = null,
  key = "sso",
  migration = FIRST_NAME
}: { checksum?: string; expectedHeadVersion?: Nullable<number>; key?: string; migration?: string } = {}) => ({
  ...applyRequest,
  expectedHeadVersion,
  files: [{ ...file, checksum, migration, ops: await createGrantOps(key) }]
});

const ready = { headVersion: null, type: "ready" };
const result = { id: 1, type: "result", warnings: [] };
const done = { after: 1, before: null, status: "success", type: "done", warnings: [] };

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
const listedRoles = named.array();
const listedKeys = named.array();
const listedRolesSchema = z.object({ roles: listedRoles });
const listedKeysSchema = z.object({ keys: listedKeys });
const listedBinding = z.object({ id: text, roleId: text });
const listedBindings = listedBinding.array();
const listedBindingsSchema = z.object({ bindings: listedBindings });

const startClient = (api: ApiClient) => {
  const { createKey, send } = api;

  const apply = async ({ body, key, signal }: { body?: unknown; key?: string; signal?: AbortSignal } = {}) =>
    send({ body: body ?? (await requestOf()), key, method: "POST", path: "/threshold/v1/catalog/apply", signal });

  const applied = async (body?: unknown) => {
    const response = await apply({ body });

    expect(response.status).toBe(statuses.ok);

    return linesOf(await response.text());
  };

  // The request as a dry run has agreed to it.
  const agreed = async (request?: Awaited<ReturnType<typeof applyRequestOf>>) => {
    const output = await agreeOn({
      request: request ?? (await requestOf()),
      send: (body) => apply({ body })
    });

    assert(output.agreed);

    return output.agreed;
  };

  const ledger = async () => {
    const response = await send({ path: "/threshold/v1/catalog/ledger" });

    return response.json();
  };

  const createRole = (name: string) => api.createRole({ name, permissions: [] });

  const roleNamed = async (name: string) => {
    const response = await send({ path: "/threshold/v1/roles" });
    const { roles } = listedRolesSchema.parse(await response.json());
    const found = roles.find((role) => role.name === name);

    assert(found);

    return found.id;
  };

  return { ...api, agreed, applied, apply, createKey, createRole, ledger, roleNamed };
};

type Client = ReturnType<typeof startClient> & { transactions: () => ReturnType<typeof transactionsOf> };

const itWithClient = itWithApi.extend<{ client: Client }>({
  client: async ({ api, database, instance: { connection } }, use) => {
    const transactions = () => transactionsOf({ db: database.db, user: connection.user });

    await use({ ...startClient(api), transactions });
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
});

describe("the app's catalog routes", () => {
  itWithClient("reads the catalog before and after an apply, at its head and at a version", async ({ client }) => {
    const read = async (path: string) => {
      const response = await client.send({ path });

      return response.json();
    };

    expect(await read("/threshold/v1/catalog")).toStrictEqual({ ...emptyCatalog, version: null });

    await client.applied(await client.agreed());
    const applied = { ...emptyCatalog, grants: { sso: { type: "boolean" } }, version: 1 };

    expect(await read("/threshold/v1/catalog")).toStrictEqual(applied);
    expect(await read("/threshold/v1/catalog?version=1")).toStrictEqual(applied);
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
    const response = await client.apply({ body: await client.agreed() });

    expect(response.status).toBe(statuses.ok);
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(linesOf(await response.text())).toMatchObject([ready, result, done]);
    expect(await client.ledger()).toStrictEqual([{ catalogVersion: 1, checksum: file.checksum, name: FIRST_NAME }]);
  });

  itWithClient("answers a dry run like an apply and keeps nothing", async ({ client }) => {
    const request = await requestOf();

    expect(await client.applied(dryRunOf(request))).toMatchObject([ready, result, done]);
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient.for([
    {
      code: "checksum_mismatch",
      next: async () => requestOf({ checksum: "b".repeat(file.checksum.length), expectedHeadVersion: 1 }),
      what: "an applied migration with other contents"
    },
    {
      code: "already_applied",
      next: async () => requestOf({ expectedHeadVersion: 1 }),
      what: "a migration applied before"
    },
    {
      code: "out_of_order",
      next: async () => requestOf({ expectedHeadVersion: 1, migration: EARLIER_NAME }),
      what: "a migration that sorts before the applied one"
    },
    {
      code: "head_mismatch",
      next: async () => requestOf({ migration: SECOND_NAME }),
      what: "an outdated expected head"
    }
  ])("answers $code in the stream to $what", async ({ code, next }, { client }) => {
    await client.applied(await client.agreed());

    expect(await client.applied(await next())).toMatchObject([{ code, type: "error" }]);
    expect(await client.ledger()).toHaveLength(1);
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
            const given = await requestOf();
            const request = JSON.stringify(dryRun ? dryRunOf(given) : given);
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
    const response = await client.apply({ body: { ...(await requestOf()), dryRun: "yes" } });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["dryRun"]] });
  });

  itWithClient("answers 400 to an apply whose operations have no hashes", async ({ client }) => {
    const grantOps = await createGrantOps("sso");
    const ops = grantOps.map(({ hash: _hash, ...entry }) => entry);
    const response = await client.apply({ body: { ...applyRequest, files: [{ ...file, ops }] } });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["files", 0, "ops", 0, "hash"]] });
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient("answers 413 to a request over the limit", async ({ client }) => {
    const response = await client.apply({ body: await requestOf({ migration: "a".repeat(bodyLimits.apply + 1) }) });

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
      const agreed = await client.agreed();
      // Takes the version that the apply will write, so that the apply waits in its transaction until the rollback.
      const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
      try {
        await holder
          .insertInto("catalog_versions")
          .values({ checksum: file.checksum, migration_name: "held", version: 1 })
          .execute();
        const abort = new AbortController();
        const response = await client.apply({ body: agreed, signal: abort.signal });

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
        expect(await client.applied(agreed)).toMatchObject([ready, result, done]);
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
      // Before the trigger, which would refuse the dry run too.
      const agreed = await client.agreed();
      const ledger = sql.table(`${ENGINE_SCHEMA}.catalog_versions`);
      const refuse = sql.id(ENGINE_SCHEMA, "refuse_at_commit");
      // Deferred, so that every line before the commit is made and only the commit fails.
      await sql`create function ${refuse}() returns trigger language plpgsql as $$ begin raise exception 'refused at commit'; end $$`.execute(
        database.db
      );
      await sql`create constraint trigger refuse_at_commit after insert on ${ledger} deferrable initially deferred for each row execute function ${refuse}()`.execute(
        database.db
      );
      const response = await client.apply({ body: agreed });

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
      expect(await next()).toMatchObject({ code: "internal_error", type: "error" });
      await expect(next()).rejects.toThrow("The apply was cut off");
      expect(client.onError).toHaveBeenCalledOnce();
      expect(await client.ledger()).toStrictEqual([]);
      client.onError.mockClear();
    }
  );

  itWithClient("refuses a dry run of two files as a whole, after the done of the first", async ({ client }) => {
    const second = await requestOf({ migration: SECOND_NAME });
    const earlier = await requestOf({ migration: EARLIER_NAME });
    const files = [...second.files, ...earlier.files];

    const request = await requestOf();

    expect(await client.applied(dryRunOf({ ...request, files }))).toMatchObject([
      ready,
      result,
      done,
      { code: "out_of_order", type: "error" }
    ]);
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient("does not hold the transaction of an apply for a client that reads slowly", async ({ client }) => {
    const response = await client.apply({ body: await client.agreed() });

    assert(response.body);

    const next = messagesOf(response.body.getReader());

    expect(await next()).toStrictEqual(ready);

    // The rest is not read yet, and the apply commits.
    await vi.waitFor(async () => expect(await client.ledger()).toHaveLength(1));

    const second = await requestOf({ expectedHeadVersion: 1, key: "history-days", migration: SECOND_NAME });

    expect(await client.applied(await client.agreed(second))).toMatchObject([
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

const booleanOp = (key: string) => ({ definition: "grant", key, op: "create", spec: { type: "boolean" } });

const fileOf = async (...keys: ReadonlyArray<string>) => {
  const {
    files: [file]
  } = await applyRequestOf({ ops: keys.map(booleanOp) });

  assert(file);

  return file;
};

type File = Awaited<ReturnType<typeof fileOf>>;

const refusedAs = (migration: string) => [
  {
    code: "step_mismatch",
    detail: `The migration ${migration}, or the catalog before it, is not what was agreed on`,
    type: "error"
  }
];

// The ops of a file with these grants, each with its valid hash.
const opsOf = async (...keys: ReadonlyArray<string>) => {
  const { ops } = await fileOf(...keys);

  return ops;
};

describe("the app's agreement on a migration", () => {
  const twoSteps = async () => {
    const given = await fileOf("sso", "audit");

    return { ...applyRequest, files: [given] };
  };

  itWithClient.for<{ change: (file: File) => Promise<File> | File; what: string }>([
    { change: async (file) => ({ ...file, ops: await opsOf("sso", "export") }), what: "other steps" },
    { change: async (file) => ({ ...file, ops: await opsOf("sso") }), what: "a dropped step" },
    { change: async (file) => ({ ...file, ops: await opsOf("audit", "sso") }), what: "swapped steps" },
    { change: (file) => ({ ...file, checksum: "b".repeat(file.checksum.length) }), what: "a changed checksum" },
    { change: (file) => ({ ...file, migration: SECOND_NAME }), what: "another file name" }
  ])("refuses $what, each with a valid hash, and writes nothing", async ({ change }, { client }) => {
    const agreed = await client.agreed(await twoSteps());
    const [file] = agreed.files;
    assert(file);
    const sent = await change(file);

    expect(await client.applied({ ...agreed, files: [sent] })).toStrictEqual(refusedAs(sent.migration));
    expect(await client.ledger()).toStrictEqual([]);
  });

  itWithClient(
    "refuses a file once the last applied migration is not what the dry run saw",
    async ({ client, database }) => {
      await client.applied(await client.agreed());
      const agreed = await client.agreed(
        await requestOf({ expectedHeadVersion: 1, key: "audit", migration: SECOND_NAME })
      );
      const changed = "b".repeat(file.checksum.length);
      await database.db
        .withSchema(ENGINE_SCHEMA)
        .withTables<EngineDB>()
        .updateTable("catalog_versions")
        .set({ checksum: changed })
        .where("version", "=", 1)
        .execute();

      expect(await client.applied(agreed)).toStrictEqual(refusedAs(SECOND_NAME));
      expect(await client.ledger()).toStrictEqual([{ catalogVersion: 1, checksum: changed, name: FIRST_NAME }]);
    }
  );

  itWithClient("answers already_applied to the same execution sent again", async ({ client }) => {
    const agreed = await client.agreed();
    await client.applied(agreed);

    expect(await client.applied(agreed)).toMatchObject([{ code: "already_applied", type: "error" }]);
    expect(await client.ledger()).toHaveLength(1);
  });

  itWithClient.for([
    { body: async () => dryRunOf(await requestOf()), dryRun: false, what: "an apply without an agreement" },
    { body: requestOf, dryRun: true, what: "a dry run with an agreement" }
  ])("answers 400 to $what", async ({ body, dryRun }, { client }) => {
    const response = await client.apply({ body: { ...(await body()), dryRun } });

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toMatchObject({ code: "invalid_input", fields: [["files", 0, "agreement"]] });
    expect(await client.ledger()).toStrictEqual([]);
  });
});

type Leaving = { abort: AbortController; reader: ReadableStreamDefaultReader<Uint8Array> };
