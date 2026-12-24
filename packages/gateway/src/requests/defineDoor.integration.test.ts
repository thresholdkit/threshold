// Only a server shows that a revocation committed while an apply is under way rolls that apply back.
import type { ApplyRequest } from "@thresholdkit/migration-protocol";

import { ENGINE_SCHEMA, catalogCommands, defineEngine, engineTrack } from "@thresholdkit/engine";
import { createPool, createTenantStorage, instanceGate, prepareStorage } from "@thresholdkit/postgres";
import { withServerLogin, withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { noTenancy } from "../composition/composition.testUtils";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { instanceOnly } from "../structure/instanceOnly";
import { defineDoor } from "./defineDoor";

const CHECKSUM_LENGTH = 64;
const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;
const request = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "a".repeat(CHECKSUM_LENGTH),
      migration: "001-first",
      ops: [{ id: 1, op: { definition: "namespace", op: "create" }, path: "items/alpha" }]
    }
  ]
} as const satisfies ApplyRequest;

const collect = async <Message>(messages: AsyncIterable<Message>) => {
  const received: Message[] = [];

  for await (const message of messages) {
    received.push(message);
  }

  return received;
};

describe("defineDoor against Postgres", () => {
  it("applies a catalog for a key that may, and rolls back once the key is revoked", async () => {
    await withTestDatabase(async (fixtures) => {
      const { db } = fixtures;
      await prepareStorage({ components: [engineTrack, gatewayTrack], db, mode: "apply", scoping: null });
      const tables = gatewayTables(db);

      const insertKey = async (roleName: "admin" | "viewer") => {
        const { keyHash, plaintext } = createKey();
        const { id } = await tables
          .insertInto("keys")
          .values({ key_hash: keyHash, name: roleName })
          .returning("id")
          .executeTakeFirstOrThrow();
        const role = await tables
          .selectFrom("roles")
          .select("id")
          .where("name", "=", roleName)
          .where("scope_kind", "=", "instance")
          .executeTakeFirstOrThrow();

        await tables
          .insertInto("role_bindings")
          .values({ role_id: role.id, scope_id: null, scope_kind: "instance", subject: createKeySubject(id) })
          .execute();

        return { id, plaintext };
      };

      await withServerLogin({
        database: fixtures,
        schemas: [ENGINE_SCHEMA, GATEWAY_SCHEMA],
        work: async (server) => {
          const { database, host, password, port, user } = server.connection;
          const admin = await insertKey("admin");
          const viewer = await insertKey("viewer");
          const pool = createPool({
            connection: { database, host, port, ssl: false, user },
            limits,
            password: async () => password
          });

          pool.on("error", () => undefined);

          try {
            const storage = createTenantStorage({ binding: noTenancy.binding, pool, schema: ENGINE_SCHEMA });
            const door = defineDoor({
              composition: { modules: [], structure: instanceOnly, tenancy: noTenancy },
              db: server.db,
              ...defineEngine<null>({ instanceGate, storage })
            });
            const call = { credential: admin.plaintext, requestId: "request", target: null };
            const apply = async (credential: string) =>
              door.apply({ ...call, credential, input: request, signal: new AbortController().signal });
            const ledger = async (credential: string) =>
              door.run({ ...call, command: { type: catalogCommands.ledger }, credential });

            expect(await apply(viewer.plaintext)).toStrictEqual({ code: "forbidden", ok: false });

            const passed = await apply(admin.plaintext);

            if (!passed.ok || !passed.result.ok) {
              throw new Error("The admin key was refused.");
            }

            // The transaction starts when the messages are read, so this revocation comes before the recheck.
            await tables.updateTable("keys").set({ revoked_at: new Date() }).where("id", "=", admin.id).execute();

            const rolledBack = await collect(passed.result.messages);

            expect(rolledBack.at(-1)).toMatchObject({ code: "unauthorized", type: "error" });

            const second = await insertKey("admin");

            expect(await ledger(admin.plaintext)).toStrictEqual({ code: "unauthenticated", ok: false });
            expect(await ledger(second.plaintext)).toMatchObject({ result: { ledger: [], ok: true } });

            const committed = await apply(second.plaintext);

            if (!committed.ok || !committed.result.ok) {
              throw new Error("The second admin key was refused.");
            }

            const done = await collect(committed.result.messages);

            expect(done.at(-1)).toMatchObject({ type: "done" });
            expect(await ledger(second.plaintext)).toMatchObject({ result: { ledger: [{ name: "001-first" }] } });
          } finally {
            await pool.end();
          }
        }
      });
    });
  });
});
