// The recovery of the owner on PostgreSQL, with a server running where it matters: which key owns the instance
// afterwards, which keys still work, and that a refusal or a failure leaves the owner as it was.
import { loginPolicies, ownerPolicies, prepareDatabase } from "@thresholdkit/boot";
import {
  defineComposition,
  defineModule,
  defineOwnerStore,
  defineStructure,
  defineTenancy,
  GATEWAY_SCHEMA,
  INSTANCE_KIND,
  instanceOnly,
  type Subject
} from "@thresholdkit/gateway";
import { anyOf, componentTenancies, reconcileModes } from "@thresholdkit/postgres";
import {
  createSeedKey,
  holdTable,
  refuseCommits,
  type TestDatabase,
  withServerLogin
} from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { startServer } from "@thresholdkit/server";
import { readConfig, settingNames } from "@thresholdkit/settings";
import { type Nullable, ok } from "@thresholdkit/utilities";
import { type Generated, type Kysely } from "kysely";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, expect, vi } from "vite-plus/test";
import { z } from "zod";

import type { RecoverComposition } from "./recoverInstance";
import type { RecoverPrompts } from "./setupPrompts";

import { allowBypassingRowSecurity } from "./expressions/roles";
import { runRecover } from "./runRecover";
import { runSetup } from "./runSetup";
import { toDatabaseUrl } from "./toDatabaseUrl";

const LIBRARY_SCHEMA = "library";
const MODE_BITS = 0o777;
const OWNER_ONLY = 0o600;
const READ_ONLY = 0o500;
const OWNER_DIRECTORY = 0o700;
const ROOT_USER = 0;
const SESSION_END_MS = 5000;
// The lines that say what a recovery did, without and with revoking.
const DONE_LINES = 2;
const DONE_LINES_AFTER_REVOKING = 3;
const statuses = { ok: 200, unauthorized: 401 } as const;
// The server waits out its grace period when the test stops it.
const SERVER_MS = 60_000;

type Connection = TestDatabase["connection"];
type Shelves = { shelves: { id: string; owner: string } };
type GatewayTables = {
  instance_owner: { subject: string };
  keys: { id: Generated<string>; key_hash: Buffer; name: string; revoked_at: Nullable<Date> };
  role_bindings: { role_id: string; scope_kind: string; subject: string };
  roles: { id: string; name: string; scope_kind: string };
};

const gatewayOf = (db: TestDatabase["db"]) => db.withTables<GatewayTables>().withSchema(GATEWAY_SCHEMA);
const shelvesOf = (db: Kysely<unknown>) => db.withTables<Shelves>().withSchema(LIBRARY_SCHEMA);

const shelfStore = defineOwnerStore({
  ownedBy: async ({ db, subjects }) => {
    const rows = await shelvesOf(db).selectFrom("shelves").select("id").where("owner", "=", anyOf(subjects)).execute();

    return rows.map(({ id }) => id);
  },
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async ({ previousOwners, to, tx }) => {
    const rows = await shelvesOf(tx)
      .updateTable("shelves")
      .set({ owner: to })
      .where("owner", "=", anyOf(previousOwners))
      .returning("id")
      .execute();

    return rows.map(({ id }) => id);
  }
});

const createShelves = async (db: Kysely<unknown>) => {
  await db.schema.createSchema(LIBRARY_SCHEMA).execute();
  await db
    .withSchema(LIBRARY_SCHEMA)
    .schema.createTable("shelves")
    .addColumn("id", "text")
    .addColumn("owner", "text")
    .execute();
};

const addFloor = async (db: Kysely<unknown>) => {
  await db.withSchema(LIBRARY_SCHEMA).schema.alterTable("shelves").addColumn("floor", "integer").execute();
};

// A module with scopes of its own, which keys can own.
const defineLibrary = ({
  migrations = { "1_shelves": { up: createShelves } },
  store = shelfStore
}: {
  migrations?: Record<string, { up: (db: Kysely<unknown>) => Promise<void> }>;
  store?: typeof shelfStore;
} = {}) =>
  defineComposition({
    modules: [
      defineModule({
        name: "library",
        owners: { shelf: store },
        scopeKinds: ["shelf", INSTANCE_KIND],
        track: {
          name: "library",
          provider: { getMigrations: async () => migrations },
          schema: LIBRARY_SCHEMA,
          tenancy: componentTenancies.instance
        }
      })
    ],
    structure: defineStructure<null, "instance" | "shelf">({
      defaultScope: { kind: INSTANCE_KIND },
      membershipKind: INSTANCE_KIND,
      resolve: async () =>
        ok({ resolution: { chain: [{ kind: INSTANCE_KIND }], target: { kind: "instance" as const } } }),
      scopeKinds: [INSTANCE_KIND, "shelf"]
    }),
    tenancy: defineTenancy({ schema: z.null() })
  });

const composition = defineLibrary();

const withoutLibrary = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

// A store that still owns something after the move, as after a write that got past the locks.
const unsettled = defineLibrary({
  store: defineOwnerStore({ ...shelfStore, ownedBy: async () => ["atlas"], transferAll: async () => [] })
});

// A store whose move PostgreSQL ends, as it ends one side of a deadlock.
const deadlocked = defineLibrary({
  store: defineOwnerStore({
    ...shelfStore,
    ownedBy: async () => [],
    transferAll: async () => {
      throw Object.assign(new Error("deadlock detected"), { code: "40P01" });
    }
  })
});

// A store whose move loses the recovery's connection: PostgreSQL ends its session between two of its statements.
const losingItsConnection = (admin: TestDatabase["db"]) =>
  defineLibrary({
    store: defineOwnerStore({
      ...shelfStore,
      transferAll: async ({ tx }) => {
        const { pid } = await tx
          .selectNoFrom((eb) => eb.fn<number>("pg_backend_pid").as("pid"))
          .executeTakeFirstOrThrow();
        // It answers once the session is gone.
        await admin
          .selectNoFrom((eb) => eb.fn("pg_terminate_backend", [eb.val(pid), eb.val(SESSION_END_MS)]).as("ended"))
          .execute();
        await shelvesOf(tx).selectFrom("shelves").select("id").execute();

        return [];
      }
    })
  });

// A store whose move fails with an error of our own.
const failing = (error: Error) =>
  defineLibrary({
    store: defineOwnerStore({
      ...shelfStore,
      transferAll: async () => {
        throw error;
      }
    })
  });

const urlOf = ({ database, host, password, port, user }: Connection) =>
  toDatabaseUrl({ database, host, password, port, user });

const twoLogins = ({ owner, server }: { owner: Connection; server: Connection }) => ({
  [settingNames.databaseMaintenanceUrl]: urlOf(owner),
  [settingNames.databaseUrl]: urlOf(server)
});

// For a run that must not ask anything.
const unasked: RecoverPrompts = { confirmRecovery: async () => expect.fail("asked to confirm") };

const recover = async ({
  app = composition,
  directory,
  env,
  isTerminal = false,
  prompts = unasked,
  revokeOthers = false,
  yes = true
}: {
  app?: RecoverComposition;
  directory: string;
  env: Record<string, string>;
  isTerminal?: boolean;
  prompts?: RecoverPrompts;
  revokeOthers?: boolean;
  yes?: boolean;
}) => {
  const lines: string[] = [];
  const keyFile = join(directory, "recovered-owner.key");
  const result = await runRecover({
    composition: app,
    env,
    isTerminal,
    keyFile,
    prompts,
    report: (line) => lines.push(line),
    revokeOthers,
    settingsFile: join(directory, "settings.env"),
    yes
  });
  const problems = result.ok ? [] : result.problems.map(({ message, setting }) => `${setting}: ${message}`);

  return { keyFile, ok: result.ok, output: [...lines, ...problems].join("\n") };
};

// A login with no right on any table yet, and a directory for the key files.
const itWithLogins = itWithDatabase.extend<{ directory: string; serverLogin: Connection }>({
  // oxlint-disable-next-line no-empty-pattern
  directory: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "recover-"));

    try {
      await use(directory);
    } finally {
      await chmod(directory, OWNER_DIRECTORY);
      await rm(directory, { force: true, recursive: true });
    }
  },
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

// An instance that was set up, whose owner's key is `ownerKey`. Its `env` is there only once it is.
const itWithInstance = itWithLogins.extend<{ env: Record<string, string>; ownerKey: string }>({
  env: async ({ database, directory, serverLogin }, use) => {
    const env = twoLogins({ owner: database.connection, server: serverLogin });
    const keyFile = join(directory, "owner.key");
    const result = await runSetup({
      composition,
      env,
      isTerminal: false,
      keyFile,
      ownerPolicy: ownerPolicies.onStart,
      prompts: {
        administrator: async () => expect.fail("asked for the administrator"),
        confirm: async () => expect.fail("asked to confirm"),
        confirmAddress: async () => expect.fail("asked about the address"),
        databaseName: async () => expect.fail("asked for the database"),
        encrypt: async () => expect.fail("asked to encrypt"),
        loginName: async () => expect.fail("asked for a login"),
        loginPassword: async () => expect.fail("asked for a password")
      },
      report: () => undefined,
      settingsFile: join(directory, "settings.env")
    });
    assert(result.ok);

    await use(env);
  },
  ownerKey: async ({ directory, env }, use) => {
    // `env` is named so that the instance is set up before its key is read.
    assert(env);
    await use(await readFile(join(directory, "owner.key"), "utf8"));
  }
});

// With a server of the instance, which stays up through the test. `ask` answers the status of a request with a key.
const itWithServer = itWithInstance.extend<{ ask: (key: string) => Promise<number> }>({
  ask: async ({ directory, env }, use) => {
    const settings = readConfig([{ ...env, [settingNames.rootKeyPath]: join(directory, "owner.key") }]);
    assert(settings.ok);
    const server = await startServer({
      composition,
      env: { ...settings.config, port: 0 },
      loginPolicy: loginPolicies.warn,
      output: { error: () => undefined, log: () => undefined },
      ownerPolicy: ownerPolicies.onStart,
      signals: new EventEmitter()
    });
    assert(server);

    try {
      await use(async (key) => {
        const answer = await fetch(`http://127.0.0.1:${server.port}/threshold/v1/roles`, {
          headers: { Authorization: `Bearer ${key}` }
        });

        return answer.status;
      });
    } finally {
      await server.stop();
    }
  }
});

// A key that is bound as admin at the instance.
const addAdminKey = async (db: TestDatabase["db"]) => {
  const { hash, key } = createSeedKey();
  const { id } = await gatewayOf(db)
    .insertInto("keys")
    .values({ key_hash: Buffer.from(hash, "hex"), name: "deploy" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await gatewayOf(db)
    .insertInto("role_bindings")
    .columns(["role_id", "scope_kind", "subject"])
    .expression((eb) =>
      eb
        .selectFrom("roles")
        .select((role) => ["id as role_id", role.val("instance").as("scope_kind"), role.val(`key:${id}`).as("subject")])
        .where("name", "=", "admin")
        .where("scope_kind", "=", "instance")
    )
    .execute();

  return key;
};

const subjectOf = async ({ db, key }: { db: TestDatabase["db"]; key: string }) => {
  const { id } = await gatewayOf(db)
    .selectFrom("keys")
    .select("id")
    .where("key_hash", "=", createHash("sha256").update(key).digest())
    .executeTakeFirstOrThrow();

  return `key:${id}` as Subject;
};

// Who owns the instance, and how many keys there are and how many of them are revoked.
const stateOf = async (db: TestDatabase["db"]) => {
  const owners = await gatewayOf(db).selectFrom("instance_owner").select("subject").execute();
  const keys = await gatewayOf(db).selectFrom("keys").select("revoked_at as revokedAt").execute();

  return {
    keys: keys.length,
    owners: owners.map(({ subject }) => subject),
    revoked: keys.filter(({ revokedAt }) => revokedAt !== null).length
  };
};

const exists = async (path: string) =>
  stat(path).then(
    () => true,
    () => false
  );

describe("a recovery with a server running", () => {
  itWithServer(
    "makes a key that works the owner, and the old owner's key is not the owner's any more",
    async ({ ask, database, directory, env, ownerKey }) => {
      const { keyFile, ok: isDone, output } = await recover({ directory, env });

      expect(output).toContain(`Recovered the owner. Its key is in ${keyFile}`);
      expect(isDone).toBe(true);
      const key = await readFile(keyFile, "utf8");
      expect(await ask(key)).toBe(statuses.ok);
      // It keeps the roles that it is bound to.
      expect(await ask(ownerKey)).toBe(statuses.ok);
      const { owners } = await stateOf(database.db);
      expect(owners).toStrictEqual([await subjectOf({ db: database.db, key })]);
    },
    SERVER_MS
  );

  itWithServer(
    "with revoking, stops the old owner's key and every other key bound at the instance",
    async ({ ask, database, directory, env, ownerKey }) => {
      const other = await addAdminKey(database.db);

      const { keyFile, output } = await recover({ directory, env, revokeOthers: true });

      expect(output.split("\n").slice(-DONE_LINES_AFTER_REVOKING)).toStrictEqual([
        "Scopes moved to it: 1. Keys revoked: 2.",
        "Running servers keep running, and need no restart.",
        "Keys that are bound or own scopes only below the instance still work, also those a leaked key made."
      ]);
      expect(await ask(ownerKey)).toBe(statuses.unauthorized);
      expect(await ask(other)).toBe(statuses.unauthorized);
      expect(await ask(await readFile(keyFile, "utf8"))).toBe(statuses.ok);
    },
    SERVER_MS
  );

  itWithServer(
    "without revoking, leaves the other keys working",
    async ({ ask, database, directory, env }) => {
      const other = await addAdminKey(database.db);

      const { output } = await recover({ directory, env });

      expect(output.split("\n").slice(-DONE_LINES)).toStrictEqual([
        "Scopes moved to it: 1. Keys revoked: 0.",
        "Running servers keep running, and need no restart."
      ]);
      expect(await ask(other)).toBe(statuses.ok);
    },
    SERVER_MS
  );

  itWithServer.skipIf(process.getuid?.() === ROOT_USER)(
    "changes nothing when the key file cannot be written, and the old key still owns",
    async ({ ask, database, directory, env, ownerKey }) => {
      const before = await stateOf(database.db);
      const shelf = { id: "atlas", owner: before.owners[0] ?? "" };
      await shelvesOf(database.db).insertInto("shelves").values(shelf).execute();
      await chmod(directory, READ_ONLY);

      const { keyFile, ok: isDone, output } = await recover({ directory, env, revokeOthers: true });

      expect(isDone).toBe(false);
      expect(output.split("\n")).toContain(
        `${keyFile}: cannot be written: EACCES: key_not_written. The owner is as before, and a file at that path holds no working key.`
      );
      expect(await stateOf(database.db)).toStrictEqual(before);
      const shelves = await shelvesOf(database.db).selectFrom("shelves").select(["id", "owner"]).execute();
      expect(shelves).toStrictEqual([shelf]);
      expect(await ask(ownerKey)).toBe(statuses.ok);
    },
    SERVER_MS
  );

  itWithServer(
    "that fails at the commit keeps the written file and does not say that nothing changed",
    async ({ ask, database, directory, env, ownerKey }) => {
      await refuseCommits({ db: database.db, name: "refuse_commit", schema: GATEWAY_SCHEMA, table: "keys" });

      const { keyFile, ok: isDone, output } = await recover({ directory, env });

      expect(isDone).toBe(false);
      expect(output).toContain(
        `${keyFile}: the commit failed after the new key was written here: P0001: commit_failed. The recovery may or may not have happened, so keep the file and try its key.`
      );
      expect(output).not.toContain("Nothing was changed");
      expect(await exists(keyFile)).toBe(true);
      expect(output).not.toContain(await readFile(keyFile, "utf8"));
      expect(await ask(ownerKey)).toBe(statuses.ok);
    },
    SERVER_MS
  );
});

describe("a recovery", () => {
  itWithInstance("moves the scopes of a module to the new owner", async ({ database, directory, env }) => {
    const { owners } = await stateOf(database.db);
    await shelvesOf(database.db)
      .insertInto("shelves")
      .values({ id: "atlas", owner: owners[0] ?? "" })
      .execute();

    const { keyFile, output } = await recover({ directory, env });

    expect(output).toContain("Scopes moved to it: 2. Keys revoked: 0.");
    const subject = await subjectOf({ db: database.db, key: await readFile(keyFile, "utf8") });
    const shelves = await shelvesOf(database.db).selectFrom("shelves").select(["id", "owner"]).execute();
    expect(shelves).toStrictEqual([{ id: "atlas", owner: subject }]);
  });

  itWithInstance("writes the key to a file that only its user reads", async ({ directory, env }) => {
    const { keyFile } = await recover({ directory, env });

    const { mode } = await stat(keyFile);
    expect(mode & MODE_BITS).toBe(OWNER_ONLY);
  });

  itWithInstance("prints no key", async ({ directory, env, ownerKey }) => {
    const { keyFile, output } = await recover({ directory, env, revokeOthers: true });

    expect(output).not.toContain(ownerKey);
    expect(output).not.toContain(await readFile(keyFile, "utf8"));
  });

  itWithInstance("with a file in the way, changes nothing", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);
    await writeFile(join(directory, "recovered-owner.key"), "kept");

    const { keyFile, ok: isDone, output } = await recover({ directory, env });

    expect(isDone).toBe(false);
    expect(output.split("\n")).toContain(
      `${keyFile}: is in the way, and a recovery never replaces a file: key_file_in_the_way. It may hold a key that you need, so move it elsewhere. Nothing was changed.`
    );
    expect(await readFile(keyFile, "utf8")).toBe("kept");
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance(
    "says what it will do, and that the other keys stop working, before it asks",
    async ({ directory, env }) => {
      const said: string[] = [];

      await runRecover({
        composition,
        env,
        isTerminal: true,
        keyFile: join(directory, "recovered-owner.key"),
        prompts: {
          confirmRecovery: async () => {
            said.push("asked");

            return false;
          }
        },
        report: (line) => said.push(line),
        revokeOthers: true,
        settingsFile: join(directory, "settings.env"),
        yes: false
      });

      expect(said.slice(1)).toStrictEqual([
        [
          "This will:",
          `  - make a new key the owner of the instance, and write it to ${join(directory, "recovered-owner.key")}`,
          "  - move to it every scope that the old owner or a key bound at the instance owns",
          "  - revoke the old owner's key and every other key bound at the instance: they stop working"
        ].join("\n"),
        "asked",
        "Nothing was changed."
      ]);
    }
  );

  itWithInstance("answered with no, changes nothing", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);

    const { keyFile, ok: isDone } = await recover({
      directory,
      env,
      isTerminal: true,
      prompts: { confirmRecovery: async () => false },
      yes: false
    });

    expect(isDone).toBe(true);
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance(
    "agreed to on a terminal, goes on, after naming the settings that could go unnoticed",
    async ({ directory, env }) => {
      const asked: (readonly string[])[] = [];

      const { ok: isDone } = await recover({
        directory,
        env,
        isTerminal: true,
        prompts: {
          confirmRecovery: async ({ settings }) => {
            asked.push(settings);

            return true;
          }
        },
        yes: false
      });

      expect(isDone).toBe(true);
      expect(asked).toStrictEqual([
        ["DATABASE_URL (from the environment)", "DATABASE_MAINTENANCE_URL (from the environment)"]
      ]);
    }
  );

  itWithInstance("without a terminal and without yes, is refused", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);

    const { keyFile, ok: isDone, output } = await recover({ directory, env, yes: false });

    expect(isDone).toBe(false);
    expect(output.split("\n")).toContain(
      "--yes: is required where there is no terminal to ask on: confirmation_required. Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance(
    "with only a login that does not own the tables, names the maintenance URL",
    async ({ database, directory, env, serverLogin }) => {
      // `env` is named so that the instance is set up.
      assert(env);
      const before = await stateOf(database.db);

      const {
        keyFile,
        ok: isDone,
        output
      } = await recover({
        directory,
        env: { [settingNames.databaseUrl]: urlOf(serverLogin) }
      });

      expect(isDone).toBe(false);
      expect(output.split("\n")).toContain(
        "DATABASE_MAINTENANCE_URL: a login to which row level security applies cannot recover the owner: login_not_owner. Set it to the login that owns the tables. Nothing was changed."
      );
      expect(await exists(keyFile)).toBe(false);
      expect(await stateOf(database.db)).toStrictEqual(before);
    }
  );

  itWithInstance.for([
    {
      app: unsettled,
      said: "DATABASE_MAINTENANCE_URL (from the environment): ownership changed while this ran: ownership_busy. Nothing was changed. Run the recovery again.",
      what: "is busy"
    },
    {
      app: deadlocked,
      said: "DATABASE_MAINTENANCE_URL (from the environment): the database ended the recovery to break a deadlock (40P01). Nothing was changed. Run the recovery again.",
      what: "ends in a deadlock"
    }
  ])("that $what says so and changes nothing", async ({ app, said }, { database, directory, env, ownerKey }) => {
    assert(ownerKey);
    const before = await stateOf(database.db);

    const { keyFile, ok: isDone, output } = await recover({ app, directory, env, revokeOthers: true });

    expect(isDone).toBe(false);
    expect(output.split("\n")).toContain(said);
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance(
    "run twice at once leaves one new owner, whose key is in the file",
    async ({ database, directory, env }) => {
      const runs: ReturnType<typeof recover>[] = [];
      // While no key can be stored, both get as far as the write of the database.
      const holder = await holdTable({ db: database.db, schema: GATEWAY_SCHEMA, table: "keys" });

      try {
        runs.push(recover({ directory, env }), recover({ directory, env }));
        await vi.waitFor(
          async () => {
            const waiting = await database.db
              .withTables<{ pg_stat_activity: { datname: string; pid: number; wait_event_type: Nullable<string> } }>()
              .selectFrom("pg_stat_activity")
              .select("pid")
              .where("datname", "=", (eb) => eb.fn<string>("current_database"))
              .where("wait_event_type", "=", "Lock")
              .execute();
            expect(waiting).toHaveLength(2);
          },
          { timeout: 20_000 }
        );
      } finally {
        await holder.rollback().execute();
        await Promise.allSettled(runs);
      }

      const done = await Promise.all(runs);
      const key = await readFile(join(directory, "recovered-owner.key"), "utf8");
      const refused = done.flatMap(({ ok: isDone, output }) => (isDone ? [] : [output]));
      expect(refused).toHaveLength(1);
      expect(refused[0]?.split("\n")).toContain(
        `${join(directory, "recovered-owner.key")}: is in the way, and a recovery never replaces a file: key_file_in_the_way. It may hold a key that you need, so move it elsewhere. Nothing was changed.`
      );
      const subject = await subjectOf({ db: database.db, key });
      expect(await stateOf(database.db)).toStrictEqual({ keys: 2, owners: [subject], revoked: 0 });
      expect(await readdir(directory)).toStrictEqual(["owner.key", "recovered-owner.key"]);
    }
  );

  itWithInstance(
    "with a login that bypasses row level security and owns no table goes through",
    async ({ database, directory, env, serverLogin }) => {
      // `env` is named so that the instance is set up, which gives this login the rights of a server.
      assert(env);
      await allowBypassingRowSecurity(serverLogin.user).execute(database.db);

      const { keyFile, ok: isDone } = await recover({
        directory,
        env: { [settingNames.databaseUrl]: urlOf(serverLogin) }
      });

      expect(isDone).toBe(true);
      const subject = await subjectOf({ db: database.db, key: await readFile(keyFile, "utf8") });
      expect(await stateOf(database.db)).toStrictEqual({ keys: 2, owners: [subject], revoked: 0 });
    }
  );

  itWithInstance("that loses its connection says so and changes nothing", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);

    const { keyFile, ok: isDone, output } = await recover({ app: losingItsConnection(database.db), directory, env });

    expect(isDone).toBe(false);
    expect(output.split("\n")).toContain(
      "DATABASE_MAINTENANCE_URL (from the environment): the recovery failed: no answer. Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance.for([
    { error: new Error("the store has a bug"), what: "without a code" },
    { error: Object.assign(new Error("the store has a bug"), { code: "shelf_missing" }), what: "with its own code" },
    {
      error: Object.assign(new Error("the store has a bug"), { code: "ERR_INVALID_ARG_TYPE" }),
      what: "with a code of a wrong call"
    }
  ])("throws a bug $what on, as it is", async ({ error }, { directory, env }) => {
    await expect(recover({ app: failing(error), directory, env })).rejects.toBe(error);
  });

  itWithInstance.for<{ settings: Record<string, string>; what: string }>([
    {
      settings: { [settingNames.seedKeyHash]: createSeedKey().hash, [settingNames.seedKeyHashFile]: "missing.hash" },
      what: "both seed settings"
    },
    { settings: { [settingNames.seedKeyHash]: "not-a-hash" }, what: "a malformed seed hash" }
  ])("with $what in the environment goes through", async ({ settings }, { directory, env }) => {
    const { ok: isDone } = await recover({ directory, env: { ...env, ...settings } });

    expect(isDone).toBe(true);
  });

  itWithInstance("of a database that is refused says why", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);
    const app = defineLibrary({ migrations: { "1_other": { up: createShelves } } });

    const { keyFile, output } = await recover({ app, directory, env });

    expect(output.split("\n")).toContain(
      "DATABASE_MAINTENANCE_URL (from the environment): the database was refused: ledger_diverged (library). Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance("of a database with migrations to run is refused", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);
    const app = defineLibrary({ migrations: { "1_shelves": { up: createShelves }, "2_floor": { up: addFloor } } });

    const { keyFile, output } = await recover({ app, directory, env });

    expect(output.split("\n")).toContain(
      "DATABASE_MAINTENANCE_URL (from the environment): the database has migrations to run: migrations_pending (library). Run the setup of this version first. Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });

  itWithInstance("of a newer database is refused", async ({ database, directory, env }) => {
    const before = await stateOf(database.db);

    const { keyFile, output } = await recover({ app: withoutLibrary, directory, env });

    expect(output.split("\n")).toContain(
      "DATABASE_MAINTENANCE_URL (from the environment): the database is newer than this version: database_ahead. Run the recovery with the version that migrated it. Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await stateOf(database.db)).toStrictEqual(before);
  });
});

describe("a recovery of an instance without an owner", () => {
  itWithLogins("that was never set up points at the setup and creates nothing", async ({ database, directory }) => {
    const {
      keyFile,
      ok: isDone,
      output
    } = await recover({
      directory,
      env: { [settingNames.databaseUrl]: urlOf(database.connection) }
    });

    expect(isDone).toBe(false);
    expect(output.split("\n")).toContain(
      "DATABASE_URL (from the environment): the instance has no owner yet: not_bootstrapped. Run the setup, which creates the first one. Nothing was changed."
    );
    expect(await exists(keyFile)).toBe(false);
    expect(await database.db.introspection.getTables()).toStrictEqual([]);
  });

  itWithLogins("that is migrated creates no owner and no key", async ({ database, directory }) => {
    await prepareDatabase({
      composition,
      db: database.db,
      mode: reconcileModes.apply,
      report: () => undefined,
      serverLogin: undefined
    });

    const { output } = await recover({ directory, env: { [settingNames.databaseUrl]: urlOf(database.connection) } });

    expect(output.split("\n")).toContain(
      "DATABASE_URL (from the environment): the instance has no owner yet: not_bootstrapped. Run the setup, which creates the first one. Nothing was changed."
    );
    expect(await stateOf(database.db)).toStrictEqual({ keys: 0, owners: [], revoked: 0 });
  });

  itWithLogins("refuses two databases at one host and port", async ({ database, directory, serverLogin }) => {
    const env = twoLogins({ owner: database.connection, server: { ...serverLogin, database: "of_the_server" } });

    const { output } = await recover({ directory, env });

    expect(output.split("\n")).toContain(
      "DATABASE_URL (from the environment), DATABASE_MAINTENANCE_URL (from the environment): name two databases at one host and port: of_the_server for the server and " +
        `${database.connection.database} for the maintenance. The recovery would change one, and the server might use the other. Give both the same database. Nothing was changed.`
    );
  });

  itWithLogins("of a database that does not answer names the setting", async ({ database, directory }) => {
    const env = { [settingNames.databaseUrl]: urlOf({ ...database.connection, port: 1 }) };

    const { output } = await recover({ directory, env });

    expect(output.split("\n")).toContain(
      "DATABASE_URL (from the environment): cannot connect: nothing answers at that host and port (ECONNREFUSED)"
    );
  });
});
