// Only a server shows that a login with the rights the gateway's README lists, and no more, can start and serve. It gets
// no rights on sequences or on other schemas.
import { ENGINE_SCHEMA, catalogCommands } from "@thresholdkit/engine";
import { GATEWAY_SCHEMA, accessPermissions, bootstrapOwner } from "@thresholdkit/gateway";
import { LEDGER_SCHEMA, prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { Kysely, PostgresDialect, sql } from "kysely";
import { randomUUID } from "node:crypto";
import { assert, describe, expect } from "vite-plus/test";

import { composition } from "./composition";
import { applyRequest, createTestPool, startTestThreshold } from "./runtime.testUtils";
import { tenancy } from "./tenancy";
import { tracks } from "./tracks";

const WRITE_RIGHTS = sql`select, insert, update, delete`;
const READ_RIGHTS = sql`select`;
const documented = [
  { rights: WRITE_RIGHTS, schema: GATEWAY_SCHEMA },
  { rights: WRITE_RIGHTS, schema: ENGINE_SCHEMA },
  { rights: READ_RIGHTS, schema: LEDGER_SCHEMA }
];

type ServerLogin = { db: Kysely<unknown>; door: Awaited<ReturnType<typeof startTestThreshold>> };

const itWithDocumentedLogin = itWithDatabase.extend<{ login: ServerLogin }>({
  login: async ({ database: { connection, db } }, use) => {
    expect(
      await prepareStorage({ components: tracks, db, mode: reconcileModes.apply, scoping: tenancy.scoping })
    ).toMatchObject({ ok: true });

    // Roles belong to the whole server, so the name is new for each run.
    const role = `documented_${randomUUID().replaceAll("-", "")}`;
    const password = randomUUID();

    await sql`create role ${sql.id(role)} login password ${sql.lit(password)}`.execute(db);

    for (const { rights, schema } of documented) {
      await sql`grant usage on schema ${sql.id(schema)} to ${sql.id(role)}`.execute(db);
      await sql`grant ${rights} on all tables in schema ${sql.id(schema)} to ${sql.id(role)}`.execute(db);
    }

    const login = { ...connection, password, user: role };
    const pool = createTestPool(login);
    const door = await startTestThreshold(login);

    try {
      await use({ db: new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) }), door });
    } finally {
      await door.close();
      await pool.end();
      await sql`drop owned by ${sql.id(role)}`.execute(db);
      await sql`drop role ${sql.id(role)}`.execute(db);
    }
  }
});

describe("a server with the rights that the README lists", () => {
  itWithDocumentedLogin("starts and serves", async ({ database, login: { db, door } }) => {
    expect(
      await prepareStorage({ components: tracks, db, mode: reconcileModes.check, scoping: tenancy.scoping })
    ).toMatchObject({ ok: true });

    const delivered: string[] = [];
    await bootstrapOwner({
      db: database.db,
      deliver: async (key) => {
        delivered.push(key);
      },
      seedKeyHash: null
    });
    const [credential = ""] = delivered;
    const call = { credential, requestId: "request", target: null };

    expect(
      await door.act({
        ...call,
        action: composition.access.roles.create.name,
        input: async () => ({
          input: { name: "auditor", permissions: [accessPermissions.catalogRead], scopeKind: "instance" },
          ok: true
        })
      })
    ).toMatchObject({ ok: true, result: { ok: true } });

    const answer = await door.apply({
      ...call,
      input: async () => ({ input: applyRequest, ok: true }),
      signal: new AbortController().signal
    });

    assert(answer.ok && answer.result.ok);

    const messages = await Array.fromAsync(answer.result.messages);

    expect(messages.at(-1)).toMatchObject({ type: "done" });
    expect(
      await door.run({ ...call, action: catalogCommands.ledger, input: async () => ({ input: {}, ok: true }) })
    ).toMatchObject({
      result: { ok: true }
    });
  });
});
