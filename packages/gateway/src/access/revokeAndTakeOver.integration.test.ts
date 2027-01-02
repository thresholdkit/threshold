// The instance owner takes over a key's scopes and revokes it in one transaction: what moves, who may ask, and what the
// writes that can run beside it meet.
import type { Kysely } from "kysely";

import { describe, expect } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { accessActions } from "../testing/accessActions.testUtils";
import { revokedAtOf } from "../testing/accessRows.testUtils";
import { keyRevoked } from "./keyScenario.testUtils";
import {
  BOARD_ID,
  CARD_ID,
  type Key,
  OUTSIDE_BOARD_ID,
  WORKSPACE_ID,
  addMembers,
  atWorkspace,
  createHold,
  done,
  failed,
  holdAfterKeyLock,
  itWithScopes,
  raceWhileHeld
} from "./ownershipScenario.testUtils";

const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f99";

const took = (transferred: ReadonlyArray<{ id: string; kind: string }>) => ({
  notices: [],
  ok: true,
  result: { ok: true, output: { transferred: expect.arrayContaining([...transferred]) } }
});
// Every scope that alice owns.
const alicesScopes = [
  { id: WORKSPACE_ID, kind: "workspace" },
  { id: BOARD_ID, kind: "board" },
  { id: OUTSIDE_BOARD_ID, kind: "board" }
];

type Act = (a: { action: string; by: Key; input: unknown; target: string }) => Promise<unknown>;

const takeOver = async ({ act, by, keyId }: { act: Act; by: Key; keyId: string }) =>
  act({ action: accessActions.keys.revoke.name, by, input: { keyId, takeOver: true }, target: "instance" });

const liveness = async ({ db, key }: { db: Kysely<unknown>; key: Key }) =>
  (await revokedAtOf({ db, id: key.id })) === null;

describe("keys.revoke with takeOver", () => {
  itWithScopes(
    "moves every scope of the key to the instance owner and revokes it, only when asked to",
    async ({ database: { db }, prepared: { act, alice, owners, revoke, root } }) => {
      expect(await revoke({ by: root, key: alice })).toStrictEqual(failed("owner_key"));

      expect(await takeOver({ act, by: root, keyId: alice.id })).toStrictEqual(took(alicesScopes));
      expect(await owners()).toMatchObject({
        [BOARD_ID]: root.subject,
        [OUTSIDE_BOARD_ID]: root.subject,
        [WORKSPACE_ID]: root.subject
      });
      expect(await liveness({ db, key: alice })).toBe(false);
      expect(
        await act({ action: accessActions.keys.list.name, by: alice, input: {}, target: atWorkspace })
      ).toMatchObject({
        ok: false
      });
    }
  );

  // alice owns the workspace that carol's board is in.
  itWithScopes.for<["alice" | "carol"]>([["alice"], ["carol"]])(
    "refuses a scope owner who does not own the instance, for the key of %s",
    async ([who], { database: { db }, prepared }) => {
      const { act, alice, owners } = prepared;
      const before = await owners();

      expect(await takeOver({ act, by: alice, keyId: prepared[who].id })).toStrictEqual(failed("forbidden"));
      expect(await owners()).toStrictEqual(before);
      expect(await liveness({ db, key: prepared[who] })).toBe(true);
    }
  );

  itWithScopes("keeps the instance owner's own key", async ({ database: { db }, prepared: { act, owners, root } }) => {
    const before = await owners();

    expect(await takeOver({ act, by: root, keyId: root.id })).toStrictEqual(failed("owner_key"));
    expect(await owners()).toStrictEqual(before);
    expect(await liveness({ db, key: root })).toBe(true);
  });

  itWithScopes(
    "moves the scopes of a key that is revoked already",
    async ({ database: { db }, prepared: { act, alice, owners, root } }) => {
      await gatewayTables(db).updateTable("keys").set({ revoked_at: new Date() }).where("id", "=", alice.id).execute();

      expect(await takeOver({ act, by: root, keyId: alice.id })).toStrictEqual(took(alicesScopes));
      expect(await owners()).toMatchObject({ [WORKSPACE_ID]: root.subject });
    }
  );

  itWithScopes(
    "only revokes a key that owns nothing, and knows no other key",
    async ({ database: { db }, prepared: { act, bob, root } }) => {
      expect(await takeOver({ act, by: root, keyId: bob.id })).toStrictEqual(keyRevoked);
      expect(await liveness({ db, key: bob })).toBe(false);
      expect(await takeOver({ act, by: root, keyId: MISSING_ID })).toStrictEqual(failed("key_not_found"));
    }
  );

  itWithScopes(
    "answers ownership_busy to a transfer to the key that it waited for, and can then be run again",
    async ({ database: { db }, server: { db: server }, prepared }) => {
      const { act, alice, bob, owners, pauses, root, transferOn } = prepared;
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, to: bob.subject }),
        hold,
        second: async () => takeOver({ act, by: root, keyId: bob.id })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("ownership_busy") });
      expect(await owners()).toMatchObject({ [WORKSPACE_ID]: bob.subject });
      expect(await liveness({ db, key: bob })).toBe(true);
      expect(await takeOver({ act, by: root, keyId: bob.id })).toStrictEqual(
        took([{ id: WORKSPACE_ID, kind: "workspace" }])
      );
    }
  );

  itWithScopes(
    "refuses a caller whose instance was transferred while it waited",
    async ({ database: { db }, server: { db: server }, prepared }) => {
      const { act, alice, bob, owners, pauses, root, transferOn } = prepared;
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: root, target: "instance", to: bob.subject }),
        hold,
        second: async () => takeOver({ act, by: root, keyId: alice.id })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("forbidden") });
      expect(await owners()).toMatchObject({ [WORKSPACE_ID]: alice.subject });
      expect(await liveness({ db, key: alice })).toBe(true);
    }
  );

  itWithScopes(
    "answers ownership_busy to the creation of a scope for the key that it waited for",
    async ({ database: { db }, prepared: { act, bob, carol, createCard, owners, root } }) => {
      const hold = createHold();

      const answers = await raceWhileHeld({
        db,
        first: async () => createCard({ beforeCommit: hold.stop, by: carol, owner: bob.subject }),
        hold,
        second: async () => takeOver({ act, by: root, keyId: bob.id })
      });

      expect(answers).toStrictEqual({ first: { ok: true }, second: failed("ownership_busy") });
      expect(await owners()).toMatchObject({ [CARD_ID]: bob.subject });
      expect(await liveness({ db, key: bob })).toBe(true);
    }
  );

  itWithScopes(
    "leaves everything as it was when a store fails after scopes have moved",
    async ({ database: { db }, prepared: { act, alice, owners, pauses, root } }) => {
      const before = await owners();
      // Workspaces have moved by the time boards are asked.
      pauses.transferAll = async () => {
        throw new Error("The boards cannot be written.");
      };

      await expect(takeOver({ act, by: root, keyId: alice.id })).rejects.toThrow("The boards cannot be written.");
      expect(await owners()).toStrictEqual(before);
      expect(await liveness({ db, key: alice })).toBe(true);
    }
  );
});
