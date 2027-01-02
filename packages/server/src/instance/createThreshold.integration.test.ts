// These start an instance from settings and secrets, with a login that does not own the tables, as a server does.
import { composition, tenancy } from "@thresholdkit/community";
import { type EngineDB, ENGINE_SCHEMA, catalogCommands, engineTrack } from "@thresholdkit/engine";
import { GATEWAY_SCHEMA, bootstrapOwner, gatewayTrack } from "@thresholdkit/gateway";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { readConfig, readSecrets, settingNames } from "@thresholdkit/settings";
import { type Nullable, ok } from "@thresholdkit/utilities";
import { sql } from "kysely";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, expect, vi } from "vite-plus/test";
import { z } from "zod";

import { createThreshold } from "./createThreshold";

const listedRolesSchema = z.object({ roles: z.object({ id: z.string(), name: z.string() }).array() });
const APPLIES_AT_ONCE = 3;
const CHECKSUM_LENGTH = 64;
// `sha256sum` of the operation below as JSON with sorted keys.
const OP_HASH = "706192c0cfb6e3d2700bbe3a5941257959bdb0fd109d2342f8e2f7acfb6968d4";
const migration = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "a".repeat(CHECKSUM_LENGTH),
      migration: "001-first",
      ops: [
        {
          hash: OP_HASH,
          id: 1,
          op: { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } },
          path: "grant:sso"
        }
      ]
    }
  ]
};

type ActivityTable = { pid: number; usename: string; wait_event_type: Nullable<string> };

// The connections that the server's login holds, as PostgreSQL sees them.
const activityOf = ({ db, user }: { db: TestDatabase["db"]; user: string }) =>
  db.withTables<{ pg_stat_activity: ActivityTable }>().selectFrom("pg_stat_activity").where("usename", "=", user);

const connectionsOf = async (login: { db: TestDatabase["db"]; user: string }) =>
  activityOf(login).select(["pid", "wait_event_type as waitEventType"]).execute();

const startInstance = async ({
  connection: { database, host, password, port, user },
  directory,
  owner
}: {
  connection: TestDatabase["connection"];
  directory: string;
  owner: TestDatabase["db"];
}) => {
  const path = join(directory, "password");
  await writeFile(path, `${password}\n`);
  const settings = readConfig([
    {
      [settingNames.databasePasswordFile]: path,
      [settingNames.databasePoolSize]: "7",
      [settingNames.databaseUrl]: `postgres://${user}@${host}:${port}/${database}`
    }
  ]);

  assert(settings.ok);

  const read = await readSecrets({
    locations: { [settingNames.databasePassword]: settings.config.database.password },
    onReadError: () => undefined
  });

  assert(read.ok);

  const onPoolError = vi.fn();
  const threshold = createThreshold({
    composition,
    config: settings.config,
    onPoolError,
    secrets: read.secrets
  });
  const delivered: string[] = [];

  await bootstrapOwner({
    db: owner,
    deliver: async (key) => {
      delivered.push(key);

      return ok();
    },
    seedKeyHash: null
  });

  const [ownerKey = ""] = delivered;
  const call = { credential: ownerKey, requestId: "request", target: null };
  const login = { db: owner, user };

  const act = ({ action, input }: { action: string; input: unknown }) =>
    threshold.act({ ...call, action, input: async () => ({ input, ok: true }) });
  const readLedger = () =>
    threshold.run({ ...call, action: catalogCommands.ledger, input: async () => ({ input: {}, ok: true }) });
  const send = async (input: unknown) => {
    const answer = await threshold.apply({
      ...call,
      input: async () => ({ input, ok: true }),
      signal: new AbortController().signal
    });

    assert(answer.ok && answer.result.ok);

    return Array.fromAsync(answer.result.messages);
  };
  // The migration as a dry run has agreed to it.
  const agree = async () => {
    const checked = await send({ ...migration, dryRun: true });
    const done = checked.find((message) => message.type === "done");

    assert(done);

    return { ...migration, files: [{ ...migration.files[0], agreement: done.agreement }] };
  };
  // The dry run, unless the request of one is given, and then the execution.
  const apply = async (agreed?: Awaited<ReturnType<typeof agree>>) => send(agreed ?? (await agree()));

  // The login gets a new password, and every open connection is cut, so that the next call has to log in.
  const changePassword = async (next: string) => {
    const open = await connectionsOf(login);
    onPoolError.mockClear();
    await sql`alter role ${sql.id(user)} password ${sql.lit(next)}`.execute(owner);
    await activityOf(login)
      .select((eb) => eb.fn<boolean>("pg_terminate_backend", ["pid"]).as("terminated"))
      .execute();
    await vi.waitFor(() => expect(onPoolError).toHaveBeenCalledTimes(open.length));
  };

  return {
    act,
    agree,
    apply,
    changePassword,
    close: threshold.close,
    login,
    path,
    readLedger,
    threshold
  };
};

type Instance = Awaited<ReturnType<typeof startInstance>>;

// `extend`, not `createItWithServerLogin`, because the instance must be closed before the login is dropped.
const it = itWithDatabase.extend<{ instance: Instance }>({
  instance: async ({ database }, use) => {
    expect(
      await prepareStorage({
        components: [engineTrack, gatewayTrack],
        db: database.db,
        mode: reconcileModes.apply,
        scoping: tenancy.scoping
      })
    ).toMatchObject({ ok: true });

    await withServerLogin({
      database,
      schemas: [ENGINE_SCHEMA, GATEWAY_SCHEMA],
      work: async ({ connection }) => {
        const directory = await mkdtemp(join(tmpdir(), "threshold-"));
        const instance = await startInstance({ connection, directory, owner: database.db });

        try {
          await use(instance);
        } finally {
          await instance.close();
          await rm(directory, { force: true, recursive: true });
        }
      }
    });
  }
});

describe("a Threshold instance", () => {
  it("applies a migration and creates a key", async ({ instance }) => {
    const messages = await instance.apply();
    expect(messages.at(-1)).toMatchObject({ type: "done" });

    const listed = await instance.act({ action: composition.access.roles.list.name, input: {} });
    assert(listed.ok && listed.result.ok);
    const viewer = listedRolesSchema.parse(listed.result.output).roles.find(({ name }) => name === "viewer");

    expect(
      await instance.act({ action: composition.access.keys.create.name, input: { name: "reader", roleId: viewer?.id } })
    ).toMatchObject({ ok: true, result: { ok: true } });
  });

  it("logs in with a password that changed in the database and in the file", async ({ instance }) => {
    await instance.readLedger();
    await writeFile(instance.path, "rotated\n");
    await instance.changePassword("rotated");

    expect(await instance.readLedger()).toMatchObject({ ok: true, result: { ok: true } });
  });

  it("is refused until the file holds the new password, and needs no restart then", async ({ instance }) => {
    await instance.readLedger();
    await instance.changePassword("rotated");

    await expect(instance.readLedger()).rejects.toMatchObject({ code: "28P01" });

    await writeFile(instance.path, "rotated\n");

    expect(await instance.readLedger()).toMatchObject({ ok: true, result: { ok: true } });
  });

  // One tenant runs one apply at a time, so one of the three holds its connections and the others are refused.
  it("answers another request while three applies are under way", async ({ database, instance }) => {
    const agreed = await instance.agree();
    // Takes the version that the apply will write, so that the apply waits in its transaction until the rollback.
    const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
    await holder
      .insertInto("catalog_versions")
      .values({ checksum: "b".repeat(CHECKSUM_LENGTH), migration_name: "held", version: 1 })
      .execute();
    const applies = Array.from({ length: APPLIES_AT_ONCE }, async () => instance.apply(agreed));

    await vi.waitFor(async () =>
      expect(await connectionsOf(instance.login)).toContainEqual(expect.objectContaining({ waitEventType: "Lock" }))
    );
    expect(await instance.readLedger()).toMatchObject({ ok: true, result: { ledger: [], ok: true } });

    await holder.rollback().execute();
    const answers = await Promise.all(applies);
    const last = answers.map((messages) => messages.at(-1));

    expect(last.filter((message) => message?.type === "done")).toHaveLength(1);
    expect(last.filter((message) => message?.type === "error")).toHaveLength(APPLIES_AT_ONCE - 1);
  });

  it("logs in for a probe too with a changed password, and tells about its connection", async ({ instance }) => {
    await instance.threshold.ping();
    await writeFile(instance.path, "rotated\n");
    // Waits until `onPoolError` was told once for each connection that is cut, here the probe's alone.
    await instance.changePassword("rotated");

    await expect(instance.threshold.ping()).resolves.toStrictEqual({ ok: true });
  });

  it("ends every connection on close, also when closed twice", async ({ instance }) => {
    await Promise.all([instance.readLedger(), instance.readLedger(), instance.threshold.ping()]);
    expect(await connectionsOf(instance.login)).not.toEqual([]);

    await Promise.all([instance.threshold.close(), instance.threshold.close()]);

    await vi.waitFor(async () => expect(await connectionsOf(instance.login)).toEqual([]));
    await expect(instance.readLedger()).rejects.toThrow();
  });
});
