import type { Nullable } from "@thresholdkit/utilities";

// Only a server shows that the database's clock decides expiry, that the subject is built in the query, and that the
// one statement's JSON, arrays and boolean come back as the types declare.
import { createPool } from "@thresholdkit/postgres";
import { Kysely, PostgresDialect, sql } from "kysely";
import { describe, expect } from "vite-plus/test";

import { now } from "../database/expressions/columnTypes";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { findCaller } from "./callerReader";
import { createKey } from "./keyFormat";
import { subjectSchema } from "./subject";

const DAY_MS = 86_400_000;
const SCOPE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

const insertKey = async ({
  db,
  expiresAt = null,
  revokedAt = null
}: {
  db: Kysely<unknown>;
  expiresAt?: Nullable<Date>;
  revokedAt?: Nullable<Date>;
}) => {
  const { keyHash, plaintext } = createKey();
  const { id } = await gatewayTables(db)
    .insertInto("keys")
    .values({ expires_at: expiresAt, key_hash: keyHash, name: "ci", revoked_at: revokedAt })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { plaintext, subject: `key:${id}` };
};

const seedBindings = async ({ db, subject }: { db: Kysely<unknown>; subject: string }) => {
  const tables = gatewayTables(db);
  const admin = await tables
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "admin")
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();

  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const empty = await tables
    .insertInto("roles")
    .values({
      name: "empty",
      owner_scope_id: SCOPE_ID,
      owner_scope_kind: "workspace",
      predefined: false,
      scope_kind: "workspace"
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  await tables
    .insertInto("role_bindings")
    .values([
      { role_id: admin.id, scope_id: null, scope_kind: "instance", subject },
      { role_id: empty.id, scope_id: SCOPE_ID, scope_kind: "workspace", subject }
    ])
    .execute();
};

const itWithGatewayTrack = createItWithServer(async () => {});

describe("findCaller against Postgres", () => {
  itWithGatewayTrack(
    "finds a key that has not expired, and no revoked, expired or unknown key",
    async ({ database: { db }, server: { db: server } }) => {
      const unbound = await insertKey({ db });
      const expiring = await insertKey({ db, expiresAt: new Date(Date.now() + DAY_MS) });
      const revoked = await insertKey({ db, revokedAt: new Date() });
      const expired = await insertKey({ db, expiresAt: new Date(Date.now() - DAY_MS) });

      const caller = await findCaller({ db: server, key: unbound.plaintext });

      expect(caller).toStrictEqual({ boundRoles: [], ownsInstance: false, subject: unbound.subject });
      expect(subjectSchema.safeParse(caller?.subject).success).toBe(true);
      expect(await findCaller({ db: server, key: expiring.plaintext })).toMatchObject({ subject: expiring.subject });
      expect(await findCaller({ db: server, key: revoked.plaintext })).toBeNull();
      expect(await findCaller({ db: server, key: expired.plaintext })).toBeNull();
      expect(await findCaller({ db: server, key: createKey().plaintext })).toBeNull();
    }
  );

  itWithGatewayTrack("treats a key as expired at the very moment of its expiry", async ({ database: { db } }) => {
    const { plaintext } = await insertKey({ db });

    // In one transaction `now()` stands still, so the key expires exactly when it is asked for.
    const caller = await db.transaction().execute(async (tx) => {
      await gatewayTables(tx).updateTable("keys").set({ expires_at: now }).execute();

      return findCaller({ db: tx, key: plaintext });
    });

    expect(caller).toBeNull();
  });

  itWithGatewayTrack(
    "reads only the caller's bindings and instance ownership, in one query",
    async ({ database: { db }, server: { db: server } }) => {
      const owner = await insertKey({ db });
      const bound = await insertKey({ db });
      await seedBindings({ db, subject: bound.subject });
      await gatewayTables(db).insertInto("instance_owner").values({ subject: owner.subject }).execute();

      // A request pays one round trip to learn who is calling.
      const queries: unknown[] = [];
      const counted = server.withPlugin({
        transformQuery: ({ node }) => {
          queries.push(node);

          return node;
        },
        transformResult: async ({ result }) => result
      });

      const caller = await findCaller({ db: counted, key: bound.plaintext });

      expect(queries).toHaveLength(1);
      expect(caller?.ownsInstance).toBe(false);
      expect(caller?.boundRoles).toHaveLength(2);
      // The query promises no order of permissions.
      const boundRoles = caller?.boundRoles.map(({ ownerScope, permissions, scope }) => ({
        ownerScope,
        permissions: permissions.toSorted(),
        scope
      }));

      expect(boundRoles).toContainEqual({
        ownerScope: null,
        permissions: ["bindings:manage", "catalog:migrate", "catalog:read", "keys:manage"],
        scope: { kind: "instance" }
      });
      expect(boundRoles).toContainEqual({
        ownerScope: { id: SCOPE_ID, kind: "workspace" },
        permissions: [],
        scope: { id: SCOPE_ID, kind: "workspace" }
      });
      expect(await findCaller({ db: server, key: owner.plaintext })).toStrictEqual({
        boundRoles: [],
        ownsInstance: true,
        subject: owner.subject
      });
    }
  );

  // A server with the owner's login has no policy behind it, so the lookup's own conditions are all there is.
  itWithGatewayTrack(
    "finds only the caller's own rows with a login that no policy holds back",
    async ({ database: { db } }) => {
      const owner = await insertKey({ db });
      await seedBindings({ db, subject: owner.subject });
      await gatewayTables(db).insertInto("instance_owner").values({ subject: owner.subject }).execute();
      const other = await insertKey({ db });

      expect(await findCaller({ db, key: other.plaintext })).toStrictEqual({
        boundRoles: [],
        ownsInstance: false,
        subject: other.subject
      });
    }
  );

  itWithGatewayTrack(
    "prepares the lookup, and sees new bindings and a revoked key on the same connection",
    async ({ database, server }) => {
      const { plaintext, subject } = await insertKey({ db: database.db });
      const { database: name, host, password, port, user } = server.connection;
      const pool = createPool({
        connection: { database: name, host, port, ssl: false, user },
        limits: { connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, max: 1, maxLifetimeSeconds: 900 },
        password: async () => password
      });
      pool.on("error", () => undefined);
      const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
      const readRuns = async () => {
        const { rows } = await sql<{ runs: number }>`
          select (generic_plans + custom_plans)::int as runs from pg_prepared_statements
        `.execute(db);

        return rows;
      };

      try {
        expect(await findCaller({ db, key: plaintext })).toMatchObject({ boundRoles: [] });

        await seedBindings({ db: database.db, subject });
        const bound = await findCaller({ db, key: plaintext });
        expect(bound?.boundRoles).toHaveLength(2);

        await gatewayTables(database.db).deleteFrom("role_bindings").where("scope_kind", "=", "instance").execute();
        const unbound = await findCaller({ db, key: plaintext });
        expect(unbound?.boundRoles).toHaveLength(1);

        await gatewayTables(database.db).updateTable("keys").set({ revoked_at: new Date() }).execute();
        expect(await findCaller({ db, key: plaintext })).toBeNull();

        expect(await readRuns()).toStrictEqual([{ runs: 4 }]);
      } finally {
        await db.destroy();
      }
    }
  );
});
