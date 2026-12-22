import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import type { Engine } from "./engine";
import type { InstanceGate } from "./storagePort";

import { createRecordingTransaction } from "../testing/recordingTransaction.testUtils";
import { createStorageDouble } from "../testing/storageDouble.testUtils";
import { defineEngine } from "./defineEngine";
import { catalogCommands } from "./engineCommand";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);

const setUp = () => {
  const storage = createStorageDouble<null>();
  const instanceGate: InstanceGate = { tryShared: vi.fn(async () => true) };

  return { ...defineEngine({ instanceGate, storage: storage.storage }), storage };
};

const applyCall = {
  actor: "actor",
  command: {
    request: {
      dryRun: false as const,
      expectedHeadVersion: null,
      files: [{ checksum: CHECKSUM, migration: "001-first", ops: [] }] as [
        { checksum: string; migration: string; ops: [] }
      ]
    },
    type: catalogCommands.apply
  },
  requestId: "request",
  tenant: null
} as const;

describe("defineEngine", () => {
  it("is typed as an Engine for the storage's tenant reference", () => {
    const { engine } = setUp();

    expectTypeOf(engine).toEqualTypeOf<Engine<null>>();
  });

  it("runs catalog.ledger through issue", async () => {
    const rows = [{ catalogVersion: 1, checksum: CHECKSUM, name: "001-first" }];
    const { tx } = await createRecordingTransaction({ respond: () => rows });
    const { engine, issue } = defineEngine({
      instanceGate: { tryShared: async () => true },
      storage: { tenantScoped: ({ work }) => work(tx) }
    });

    const result = await engine.run(
      issue({ actor: "actor", command: { type: catalogCommands.ledger }, requestId: "request", tenant: null })
    );

    expect(result).toStrictEqual({ ledger: rows, ok: true });
  });

  it("apply accepts only calls issued by the same engine", async () => {
    const first = setUp();
    const second = setUp();
    const guard = { recheck: async () => true };
    const { signal } = new AbortController();
    const readAll = async (messages: AsyncIterable<{ type: string }>) => {
      const types: string[] = [];

      for await (const message of messages) {
        types.push(message.type);
      }

      return types;
    };

    const foreign = await readAll(first.engine.apply({ call: second.issue(applyCall), guard, signal }));
    const unissued = await readAll(first.engine.apply({ call: applyCall, guard, signal }));

    expect(foreign).toStrictEqual(["error"]);
    expect(unissued).toStrictEqual(["error"]);
    expect(first.storage.scopes).toStrictEqual([]);
  });
});
