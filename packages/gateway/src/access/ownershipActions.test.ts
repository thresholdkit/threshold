import { describe, expect, it } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";

import { createKeySubject, type Subject } from "../identity/subject";
import { createMemoryOwnerStore } from "../testing/ownerStores.testUtils";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineOwnershipActions } from "./ownershipActions";

const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const HEIR_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05";

const heir = createKeySubject(HEIR_ID);

// What the action answers before it opens a transaction. The rest is proven against PostgreSQL.
const transferWith = (owners: Record<string, Subject>) => {
  const { db, queries, transactions } = createTestDb();
  const { "ownership.transfer": transfer } = defineOwnershipActions({
    membershipKind: "workspace",
    owners: { board: createMemoryOwnerStore({ kind: "board", owners, steps: [] }) },
    scopeKinds: ["instance", "workspace", "board"]
  });
  const context = {
    db,
    resolution: {
      chain: [{ id: BOARD_ID, kind: "board" }, { kind: "instance" }],
      target: { kind: "instance" }
    }
  } satisfies Pick<ActionContext, "db" | "resolution">;
  // oxlint-disable-next-line typescript/consistent-type-assertions -- only what the action reads before it writes
  const run = () => transfer.run({ context: context as unknown as ActionContext, input: { to: heir } });

  return { queries, run, transactions, transfer };
};

describe("ownership.transfer", () => {
  it("is a security action for owners", () => {
    expect(transferWith({}).transfer).toMatchObject({ class: "security", policy: { owner: true } });
  });

  it("answers same_owner before it writes", async () => {
    const { run, transactions } = transferWith({ [BOARD_ID]: heir });

    expect(await run()).toStrictEqual({ code: "same_owner", ok: false });
    expect(transactions).toStrictEqual([]);
  });

  it("answers owner_changed for a scope without an owner", async () => {
    const { run, transactions } = transferWith({});

    expect(await run()).toStrictEqual({ code: "owner_changed", ok: false });
    expect(transactions).toStrictEqual([]);
  });

  it.each([{ to: "key:abc" }, { to: "" }, { scope: BOARD_ID, to: heir }])(
    "answers invalid_input for %j",
    async (input) => {
      const { queries, transfer } = transferWith({});
      const context = {} as ActionContext;

      expect(await transfer.run({ context, input })).toStrictEqual({ code: "invalid_input", ok: false });
      expect(queries).toStrictEqual([]);
    }
  );
});
