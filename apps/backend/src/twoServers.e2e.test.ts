// Two running servers on one database act as one instance. Everything goes over HTTP to the addresses that are given, and
// every name is new, so the tests can run again on the same instance.
import { accessPermissions, createKeySubject } from "@thresholdkit/gateway";
import { type Nullable } from "@thresholdkit/utilities";
import { randomUUID } from "node:crypto";
import { assert, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { agreeOn, applyRequest, createGrantOps } from "./runtime.testUtils";

const environmentSchema = z
  .object({
    THRESHOLD_E2E_FIRST_URL: z.url(),
    THRESHOLD_E2E_OWNER_KEY: z.string().min(1),
    // `key:<id>` of the owner's key. No route tells it, and the ownership cannot be given back without it.
    THRESHOLD_E2E_OWNER_SUBJECT: z.string().startsWith("key:"),
    THRESHOLD_E2E_SECOND_URL: z.url()
  })
  // With one server at both, every test would pass and show nothing.
  .refine((given) => new URL(given.THRESHOLD_E2E_FIRST_URL).host !== new URL(given.THRESHOLD_E2E_SECOND_URL).host, {
    error: "is the address of the first server",
    path: ["THRESHOLD_E2E_SECOND_URL"]
  });
const environment = environmentSchema.parse(process.env);
const ownerKey = environment.THRESHOLD_E2E_OWNER_KEY;
const ownerSubject = environment.THRESHOLD_E2E_OWNER_SUBJECT;

const statuses = { conflict: 409, forbidden: 403, ok: 200, unauthorized: 401 } as const;

const createdSchema = z.object({ id: z.string() });
const createdKeySchema = z.object({ id: z.string(), key: z.string() });
const listedBinding = z.object({ id: z.string(), subject: z.string() });
const listedBindings = listedBinding.array();
const listedBindingsSchema = z.object({ bindings: listedBindings });
const catalogSchema = z.object({ version: z.number().nullable() });
const ledgerEntry = z.object({ catalogVersion: z.number(), checksum: z.string(), name: z.string() });
const ledgerSchema = ledgerEntry.array();

const serverAt = (url: string) => {
  const send = async ({
    body,
    key = ownerKey,
    method = "GET",
    path
  }: {
    body?: unknown;
    key?: Nullable<string>;
    method?: string;
    path: string;
  }) =>
    fetch(new URL(path, url), {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key === null ? {} : { Authorization: `Bearer ${key}` })
      },
      method
    });

  const read = async (path: string): Promise<unknown> => {
    const response = await send({ path });

    expect(response.status).toBe(statuses.ok);

    return response.json();
  };

  const post = async ({ body, path }: { body: unknown; path: string }): Promise<unknown> => {
    const response = await send({ body, method: "POST", path });

    expect(response.status).toBe(statuses.ok);

    return response.json();
  };

  const createRole = async (permissions: ReadonlyArray<string>) => {
    const body = { name: `e2e-${randomUUID()}`, permissions, scopeKind: "instance" };

    return createdSchema.parse(await post({ body, path: "/threshold/v1/roles" })).id;
  };

  // A key with a new role of these permissions.
  const createKey = async (permissions: ReadonlyArray<string>) => {
    const body = { name: "e2e", roleId: await createRole(permissions) };

    return createdKeySchema.parse(await post({ body, path: "/threshold/v1/keys" }));
  };

  const grantRole = async (subject: string) => {
    await post({ body: { roleId: await createRole([]), subject }, path: "/threshold/v1/bindings" });
  };

  const revokeKey = async (keyId: string) => {
    await post({ body: { keyId }, path: "/threshold/v1/keys/revoke" });
  };

  const unbindKey = async (keyId: string) => {
    const { bindings } = listedBindingsSchema.parse(await read("/threshold/v1/bindings"));
    const binding = bindings.find(({ subject }) => subject === createKeySubject(keyId));

    assert(binding);

    const response = await send({ method: "DELETE", path: `/threshold/v1/bindings/${binding.id}` });

    expect(response.status).toBe(statuses.ok);
  };

  const transfer = async ({ key, to }: { key?: string; to: string }) =>
    send({ body: { to }, key, method: "POST", path: "/threshold/v1/ownership/transfer" });

  const head = async () => catalogSchema.parse(await read("/threshold/v1/catalog")).version;

  const ledger = async () => ledgerSchema.parse(await read("/threshold/v1/catalog/ledger"));

  // The messages of an apply, one for each line.
  const apply = async (body: unknown) => {
    const response = await send({ body, method: "POST", path: "/threshold/v1/catalog/apply" });

    expect(response.status).toBe(statuses.ok);

    const text = await response.text();

    return text.split("\n").flatMap((line) => (line ? [JSON.parse(line) as unknown] : []));
  };

  return { apply, createKey, grantRole, head, ledger, revokeKey, send, transfer, unbindKey };
};

const first = serverAt(environment.THRESHOLD_E2E_FIRST_URL);
const second = serverAt(environment.THRESHOLD_E2E_SECOND_URL);

const servers = [
  { server: first, what: "the first server" },
  { server: second, what: "the second server" }
];
const directions = [
  { from: first, other: second, what: "the first server" },
  { from: second, other: first, what: "the second server" }
];

const [file] = applyRequest.files;

// The next migration, agreed to by a dry run on this server. Names sort by when they were made, so each one comes after
// those of earlier tests and runs.
const nextMigration = async (server: ReturnType<typeof serverAt>) => {
  const migration = `e2e-${Date.now()}-${randomUUID()}`;
  const head = await server.head();

  const { agreed } = await agreeOn({
    request: {
      ...applyRequest,
      expectedHeadVersion: head,
      files: [{ ...file, migration, ops: await createGrantOps(migration) }]
    },
    send: (body) => server.send({ body, method: "POST", path: "/threshold/v1/catalog/apply" })
  });

  assert(agreed);

  return {
    entry: { catalogVersion: (head ?? 0) + 1, checksum: file.checksum, name: migration },
    head,
    request: agreed
  };
};

const appliedMessages = ({ after, before }: { after: number; before: Nullable<number> }) => [
  { headVersion: before, type: "ready" },
  { id: 1, type: "result", warnings: [] },
  {
    after,
    agreement: expect.any(String),
    before,
    report: { durationMs: expect.any(Number), ops: 1 },
    status: "success",
    type: "done",
    warnings: []
  }
];

describe("two servers of one instance", () => {
  it.each(servers)("lets the owner's key in on $what", async ({ server }) => {
    const response = await server.send({ path: "/threshold/v1/roles" });

    expect(response.status).toBe(statuses.ok);
  });

  it.each(servers)("answers 401 to a request without a key on $what", async ({ server }) => {
    const response = await server.send({ key: null, path: "/threshold/v1/roles" });

    expect(response.status).toBe(statuses.unauthorized);
  });

  it.each(directions)("takes at once on the other server a key made on $what", async ({ from, other }) => {
    const { key } = await from.createKey([]);

    const response = await other.send({ key, path: "/threshold/v1/roles" });

    expect(response.status).toBe(statuses.ok);
  });

  it.each(directions)("refuses at once on the other server a key revoked on $what", async ({ from, other }) => {
    const { id, key } = await from.createKey([]);
    const before = await other.send({ key, path: "/threshold/v1/roles" });

    await from.revokeKey(id);
    const after = await other.send({ key, path: "/threshold/v1/roles" });

    expect(before.status).toBe(statuses.ok);
    expect(after.status).toBe(statuses.unauthorized);
  });

  it.each(directions)("refuses on the other server what a binding removed on $what gave", async ({ from, other }) => {
    const { id, key } = await from.createKey([accessPermissions.catalogRead]);
    const before = await other.send({ key, path: "/threshold/v1/catalog/ledger" });

    await from.unbindKey(id);
    const after = await other.send({ key, path: "/threshold/v1/catalog/ledger" });

    expect(before.status).toBe(statuses.ok);
    expect(after.status).toBe(statuses.forbidden);
    expect(await after.json()).toMatchObject({ code: "forbidden" });
  });

  it.each(directions)("applies on $what what the other server agreed to", async ({ from, other }) => {
    const { entry, head, request } = await nextMigration(other);

    const messages = await from.apply(request);

    expect(messages).toStrictEqual(appliedMessages({ after: entry.catalogVersion, before: head }));
    expect(await other.ledger()).toContainEqual(entry);
    expect(await other.head()).toBe(entry.catalogVersion);
    expect(await from.head()).toBe(entry.catalogVersion);
  });

  it("applies once a migration that both servers are given at the same time", async () => {
    const { entry, head, request } = await nextMigration(first);

    const outcomes = await Promise.all([first.apply(request), second.apply(request)]);

    // The winner has more lines than the one that is refused. That one finds the lock taken, or the migration applied.
    const [winner, loser] = outcomes.toSorted((left, right) => right.length - left.length);
    const ledger = await second.ledger();

    expect(winner).toStrictEqual(appliedMessages({ after: entry.catalogVersion, before: head }));
    expect(loser).toStrictEqual([
      expect.toBeOneOf([
        { code: "in_progress", detail: "Another migration is running", type: "error" },
        { code: "already_applied", detail: `Migration ${entry.name} is already applied`, type: "error" }
      ])
    ]);
    expect(ledger.filter(({ name }) => name === entry.name)).toStrictEqual([entry]);
  });

  it.each(directions)("holds on the other server an ownership moved on $what", async ({ from, other }) => {
    // Only a member of the instance can be given it back.
    await from.grantRole(ownerSubject);
    const successor = await from.createKey([]);

    try {
      const moved = await from.transfer({ to: createKeySubject(successor.id) });
      const byOldOwner = await other.transfer({ to: ownerSubject });
      const back = await other.transfer({ key: successor.key, to: ownerSubject });
      // Only the owner is told that the new owner owns the instance already.
      const owned = await from.transfer({ to: ownerSubject });

      expect(moved.status).toBe(statuses.ok);
      expect(byOldOwner.status).toBe(statuses.forbidden);
      expect(await byOldOwner.json()).toMatchObject({ code: "forbidden" });
      expect(back.status).toBe(statuses.ok);
      expect(owned.status).toBe(statuses.conflict);
      expect(await owned.json()).toMatchObject({ code: "same_owner" });
    } finally {
      // For a failure above. It is refused when the first owner has the ownership back.
      await from.transfer({ key: successor.key, to: ownerSubject });
    }
  });

  it.each(servers)("says on $what that every system is up", async ({ server }) => {
    const all = await server.send({ key: null, path: "/status" });
    const system = await server.send({ key: null, path: "/status/system" });

    expect(all.status).toBe(statuses.ok);
    expect(await all.json()).toStrictEqual({ db: "up", requests: "up", system: "up" });
    expect(system.status).toBe(statuses.ok);
    expect(await system.json()).toStrictEqual({ status: "up" });
  });
});
