import { type EngineStorage, type InstanceGate, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { describe, expect, it } from "vite-plus/test";

const storage = {
  tenantScoped: async ({ tenant }) => {
    throw new Error(`storage is not used by these assertions: ${String(tenant)}`);
  }
} satisfies EngineStorage<null>;

const instanceGate = {
  tryShared: async () => true
} satisfies InstanceGate;

describe("the backend tenancy", () => {
  // The app has no tenants, so its calls reach the storage with none.
  it("keeps a null tenant through issue", () => {
    const { issue } = defineEngine({ instanceGate, storage });
    const call = issue({
      actor: "actor",
      command: { type: catalogCommands.ledger },
      requestId: "request",
      tenant: null
    });

    expect(call.tenant).toBeNull();
  });
});
