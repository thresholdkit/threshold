import { describe, expect, it } from "vite-plus/test";

import { createMemoryOwnerStore } from "../testing/ownerStores.testUtils";
import { createTestDb } from "../testing/testDb.testUtils";
import { moveOwnedScopes, moveScopes } from "./moveOwnedScopes";

const workspace = { id: "w", kind: "workspace" };

const move = async ({ from }: { from: "key:1" | "key:9" }) => {
  const steps: unknown[] = [];
  const { db } = createTestDb();
  const owners = {
    board: createMemoryOwnerStore({ kind: "board", owners: {}, steps }),
    card: createMemoryOwnerStore({ kind: "card", owners: {}, steps }),
    workspace: createMemoryOwnerStore({ kind: "workspace", owners: { w: "key:1" }, steps })
  };
  const result = await db.transaction().execute((tx) =>
    moveOwnedScopes({
      from,
      owners,
      scopeKinds: ["instance", "workspace", "board", "card"],
      target: workspace,
      to: "key:2",
      tx
    })
  );

  return { result, steps };
};

describe("moveOwnedScopes", () => {
  it("moves the target, then each kind listed after it, within the target", async () => {
    expect(await move({ from: "key:1" })).toStrictEqual({
      result: { ok: true },
      steps: [
        ["transfer", "workspace", "w", "key:1", "key:2"],
        ["transferAll", "board", workspace, ["key:1"], "key:2"],
        ["transferAll", "card", workspace, ["key:1"], "key:2"]
      ]
    });
  });

  it("moves nothing inside a target that changed hands", async () => {
    expect(await move({ from: "key:9" })).toStrictEqual({
      result: { code: "owner_changed", ok: false },
      steps: [["transfer", "workspace", "w", "key:9", "key:2"]]
    });
  });
});

describe("moveScopes", () => {
  it("asks each kind once for all the owners, outermost first, and returns what moved", async () => {
    const steps: unknown[] = [];
    const { db } = createTestDb();
    const board = createMemoryOwnerStore({ kind: "board", owners: {}, steps });
    const workspaces = createMemoryOwnerStore({ kind: "workspace", owners: {}, steps });
    board.transferAll.mockImplementation(async ({ previousOwners }) => {
      steps.push(["board", previousOwners]);

      return ["b"];
    });
    workspaces.transferAll.mockImplementation(async ({ previousOwners }) => {
      steps.push(["workspace", previousOwners]);

      return ["w"];
    });
    const owners = { board, workspace: workspaces };
    const moved = await db.transaction().execute((tx) =>
      moveScopes({
        kinds: ["workspace", "board"],
        owners,
        previousOwners: ["key:1", "key:2"],
        to: "key:3",
        tx,
        within: null
      })
    );

    expect(moved).toStrictEqual([
      { id: "w", kind: "workspace" },
      { id: "b", kind: "board" }
    ]);
    expect(steps).toStrictEqual([
      ["workspace", ["key:1", "key:2"]],
      ["board", ["key:1", "key:2"]]
    ]);
  });
});
