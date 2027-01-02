// Only a server shows what the creation of a scope locks and reads again: who may still create it, who may own it,
// and how it serializes with a transfer of a scope around it.
import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { describe, expect } from "vite-plus/test";

import type { Subject } from "../identity/subject";
import type { ScopeChain, ScopeRef } from "../structure/defineStructure";

import { accessPermissions } from "../authorization/permissions";
import { gatewayTables } from "../database/gatewayTables";
import { writeTransaction } from "../shared/writeTransaction";
import { bindRole, insertKey, insertRole } from "../testing/accessRows.testUtils";
import { checkNewOwner } from "./checkNewOwner";
import {
  CARD_ID,
  NEW_WORKSPACE_ID,
  OTHER_WORKSPACE_ID,
  SCOPE_KINDS,
  WORKSPACE_ID,
  defineScopeOwners,
  itWithScopes,
  type Pauses,
  CAROLS_BOARD_ID,
  atWorkspace,
  atCarolsBoard,
  createHold,
  raceWhileHeld,
  holdAfterKeyLock,
  failed,
  done,
  addMembers
} from "./ownershipScenario.testUtils";

const EXPIRED = new Date("2000-01-01T00:00:00Z");
const LATER = new Date("2999-01-01T00:00:00Z");

// What creating a scope asks first, outside of any action.
const check = ({
  chain,
  db,
  memberOf,
  principal
}: {
  chain: ScopeChain;
  db: Kysely<unknown>;
  memberOf: ReadonlyList<ScopeRef>;
  principal: Subject;
}) =>
  writeTransaction({
    db,
    run: (tx) =>
      checkNewOwner({
        chain,
        memberOf,
        owner: principal,
        owners: defineScopeOwners({}),
        principal,
        scopeKinds: SCOPE_KINDS,
        // As a policy that only an owner of a scope around the new one passes.
        stillAllowed: async ({ ownedScopes }) => ownedScopes.length > 0,
        tx
      })
  });

// The gate admits the caller, what let it in is handed on, and only then does the action create.
const createAfter = async ({
  create,
  handOn,
  pauses
}: {
  create: () => Promise<unknown>;
  handOn: () => Promise<unknown>;
  pauses: Pauses;
}) => {
  const hold = createHold();
  pauses.admitted = async () => {
    delete pauses.admitted;
    await hold.stopAt(0);
  };
  const created = create();

  try {
    await hold.reached;
    expect(await handOn()).toStrictEqual(done);
  } finally {
    hold.release();
    await Promise.allSettled([created]);
  }

  return created;
};

describe("the first owner of a new scope against Postgres", () => {
  itWithScopes.for<{ code: string; owner: (db: Kysely<unknown>) => Promise<Subject>; what: string }>([
    {
      code: "owner_key_expires",
      owner: async (db) => {
        const { subject } = await insertKey({ db, expiresAt: LATER });

        return subject;
      },
      what: "a key that will expire"
    },
    {
      code: "owner_inactive",
      owner: async (db) => {
        const { subject } = await insertKey({ db, expiresAt: EXPIRED });

        return subject;
      },
      what: "an expired key"
    },
    {
      code: "owner_inactive",
      owner: async (db) => {
        const { subject } = await insertKey({ db, revokedAt: new Date() });

        return subject;
      },
      what: "a revoked key"
    },
    { code: "owner_inactive", owner: async () => "user:1", what: "a user" }
  ])(
    "answers $code and creates nothing when the first owner is $what",
    async ({ code, owner }, { database: { db }, prepared: { createScope, owners, root } }) => {
      const answer = await createScope({ by: root, owner: await owner(db), target: "instance" });

      expect(answer).toStrictEqual(failed(code));
      expect(await owners()).not.toHaveProperty(NEW_WORKSPACE_ID);
    }
  );

  itWithScopes(
    "refuses a first owner who is no member of a scope that it has to be a member of",
    async ({ prepared: { alice }, server: { db } }) => {
      const workspace = { id: WORKSPACE_ID, kind: "workspace" };

      const answer = await check({
        chain: [workspace, { kind: "instance" }],
        db,
        memberOf: [{ id: OTHER_WORKSPACE_ID, kind: "workspace" }],
        principal: alice.subject
      });

      expect(answer).toStrictEqual({ code: "owner_not_member", ok: false });
    }
  );

  itWithScopes(
    "does not count a scope that the caller owns outside the target",
    async ({ prepared: { alice }, server: { db } }) => {
      const answer = await check({
        chain: [{ id: OTHER_WORKSPACE_ID, kind: "workspace" }, { kind: "instance" }],
        db,
        memberOf: [{ id: WORKSPACE_ID, kind: "workspace" }],
        principal: alice.subject
      });

      expect(answer).toStrictEqual({ code: "forbidden", ok: false });
    }
  );

  itWithScopes(
    "refuses to create for a caller whose role was removed after it was admitted",
    async ({ database: { db }, prepared: { bob, createScope, owners, pauses } }) => {
      const workspace = { id: WORKSPACE_ID, kind: "workspace" };
      const permissions = [accessPermissions.keysManage];
      const roleId = await insertRole({ db, name: "creator", permissions, scopeKind: "workspace" });
      const bindingId = await bindRole({ db, roleId, scope: workspace, subject: bob.subject });
      pauses.admitted = async () => {
        delete pauses.admitted;
        await gatewayTables(db).deleteFrom("role_bindings").where("id", "=", bindingId).execute();
      };

      const answer = await createScope({ action: "scopes.createAsManager", by: bob });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "moves a card that was being created on another's board while the workspace changed hands",
    async ({ database: { db }, prepared: { alice, bob, carol, createCard, owners, transfer } }) => {
      const hold = createHold();

      const answers = await raceWhileHeld({
        db,
        first: async () => createCard({ beforeCommit: hold.stop, by: carol, owner: alice.subject }),
        hold,
        second: async () => transfer({ by: alice, to: bob.subject })
      });

      expect(answers).toStrictEqual({ first: { ok: true }, second: done });
      expect(await owners()).toMatchObject({ [CARD_ID]: bob.subject, [CAROLS_BOARD_ID]: carol.subject });
    }
  );

  itWithScopes(
    "refuses to create a card for the old owner once the workspace's transfer is under way",
    async ({
      database: { db },
      server: { db: server },
      prepared: { alice, bob, carol, createCard, owners, pauses, transferOn }
    }) => {
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, to: bob.subject }),
        hold,
        second: async () => createCard({ by: carol, owner: alice.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: { code: "owner_changed", ok: false } });
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "refuses a scope of its own to a caller that handed on the containing scope after it was admitted",
    async ({ prepared: { alice, bob, createScope, owners, pauses, transfer } }) => {
      const answer = await createAfter({
        create: async () => createScope({ by: alice }),
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "refuses a scope of its own to a caller that handed on the instance after it was admitted",
    async ({ database: { db }, prepared: { bob, createScope, owners, pauses, root, transfer } }) => {
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });

      const answer = await createAfter({
        create: async () => createScope({ by: root, target: "instance" }),
        handOn: async () => transfer({ by: root, target: "instance", to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(NEW_WORKSPACE_ID);
    }
  );

  // The instance is not locked for a caller that was not bound to it at first, so it could be handed on again before
  // the commit.
  itWithScopes(
    "does not count the instance for a scope of its own when the caller was given it while it created",
    async ({ database: { db }, prepared: { alice, bob, createScope, owners, pauses, root, transfer } }) => {
      const answer = await createAfter({
        create: async () => {
          // Asked once the first owner has been read, while the owner rows are locked.
          pauses.transfer = async () => {
            delete pauses.transfer;
            await addMembers({ db, members: [alice], scopeId: null, scopeKind: "instance" });
            expect(await transfer({ by: root, target: "instance", to: alice.subject })).toStrictEqual(done);
          };

          return createScope({ by: alice });
        },
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "lets a caller that a role permits create after it handed on the containing scope",
    async ({ database: { db }, prepared: { alice, bob, createScope, owners, pauses, transfer } }) => {
      const tables = gatewayTables(db);
      const { id } = await tables
        .insertInto("roles")
        .values({ name: "manager", scope_kind: "workspace" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tables
        .insertInto("role_permissions")
        .values({ permission: accessPermissions.keysManage, role_id: id })
        .execute();
      await tables
        .insertInto("role_bindings")
        .values({ role_id: id, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: alice.subject })
        .execute();

      const answer = await createAfter({
        create: async () => createScope({ action: "scopes.createAsManager", by: alice }),
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [CARD_ID]: alice.subject });
    }
  );

  itWithScopes(
    "lets the instance owner create a scope for another",
    async ({ prepared: { bob, createScope, owners, root } }) => {
      expect(await createScope({ by: root, owner: bob.subject, target: "instance" })).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [NEW_WORKSPACE_ID]: bob.subject });
    }
  );

  itWithScopes.for([
    { by: "alice", created: CARD_ID, of: "the workspace", over: atWorkspace, scope: atCarolsBoard },
    { by: "root", created: NEW_WORKSPACE_ID, of: "the instance", over: "instance", scope: "instance" }
  ] as const)(
    "makes a transfer of $of wait for a scope that is being created, and moves it with the rest",
    async ({ by, created, over, scope }, { database: { db }, prepared }) => {
      const { bob, createScope, owners, pauses, transfer } = prepared;
      const caller = prepared[by];
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });
      const hold = createHold();
      pauses.created = async (tx) => {
        delete pauses.created;
        await hold.stop(tx);
      };

      const { first, second } = await raceWhileHeld({
        db,
        first: async () => createScope({ by: caller, target: scope }),
        hold,
        second: async () => transfer({ by: caller, target: over, to: bob.subject })
      });

      expect(first).toStrictEqual(done);
      expect(second).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [created]: bob.subject });
    }
  );
});
