// Only a server shows that a login with the rights the gateway's README lists, and no more, can start and serve. The setup
// gives it no rights on sequences or on other schemas.
import { composition } from "@thresholdkit/community";
import { catalogCommands } from "@thresholdkit/engine";
import { accessPermissions } from "@thresholdkit/gateway";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { Kysely, PostgresDialect } from "kysely";
import { assert, describe, expect } from "vite-plus/test";

import { agreedBy, applyRequest, createTestPool, dryRunOf, startTestThreshold } from "./runtime.testUtils";
import { itWithPreparedInstance } from "./setup.testUtils";

type ServerLogin = { db: Kysely<unknown>; door: Awaited<ReturnType<typeof startTestThreshold>> };

const itWithDocumentedLogin = itWithPreparedInstance.extend<{ login: ServerLogin }>({
  login: async ({ instance: { connection } }, use) => {
    const pool = createTestPool(connection);
    const door = await startTestThreshold(connection);

    try {
      await use({ db: new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) }), door });
    } finally {
      await door.close();
      await pool.end();
    }
  }
});

describe("a server with the rights that the README lists", () => {
  itWithDocumentedLogin("starts and serves", async ({ instance: { ownerKey }, login: { db, door } }) => {
    const { access, tenancy, tracks } = composition;

    expect(
      await prepareStorage({ components: tracks, db, mode: reconcileModes.check, scoping: tenancy.scoping })
    ).toMatchObject({ ok: true });

    const call = { credential: ownerKey, requestId: "request", target: null };

    expect(
      await door.act({
        ...call,
        action: access.roles.create.name,
        input: async () => ({
          input: { name: "auditor", permissions: [accessPermissions.catalogRead], scopeKind: "instance" },
          ok: true
        })
      })
    ).toMatchObject({ ok: true, result: { ok: true } });

    const apply = async (input: unknown) => {
      const answer = await door.apply({
        ...call,
        input: async () => ({ input, ok: true }),
        signal: new AbortController().signal
      });

      assert(answer.ok && answer.result.ok);

      return Array.fromAsync(answer.result.messages);
    };
    const agreed = agreedBy({ answers: await apply(dryRunOf(applyRequest)), request: applyRequest });

    assert(agreed);

    const messages = await apply(agreed);

    expect(messages.at(-1)).toMatchObject({ type: "done" });
    expect(
      await door.run({ ...call, action: catalogCommands.ledger, input: async () => ({ input: {}, ok: true }) })
    ).toMatchObject({
      result: { ok: true }
    });
  });
});
