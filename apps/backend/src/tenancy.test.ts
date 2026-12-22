import { type EngineStorage, type InstanceGate, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { type TenantRefOf } from "@thresholdkit/gateway";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { tenancy } from "./tenancy";

const storage = {
  tenantScoped: async ({ tenant }) => {
    throw new Error(`storage is not used by these assertions: ${String(tenant)}`);
  }
} satisfies EngineStorage<null>;

const instanceGate = {
  tryShared: async () => true
} satisfies InstanceGate;

describe("the backend tenancy", () => {
  it("has no tenant reference and no scoping", () => {
    expectTypeOf<TenantRefOf<typeof tenancy>>().toEqualTypeOf<null>();
    expect(tenancy.scoping).toBeNull();
  });

  it("keeps a null tenant through issue and freezes the call", () => {
    const { issue } = defineEngine({ instanceGate, storage });
    const call = issue({
      actor: "actor",
      command: { type: catalogCommands.ledger },
      requestId: "request",
      tenant: null
    });

    expect(call.tenant).toBeNull();
    expect(Object.isFrozen(call)).toBe(true);
  });

  it("rejects a non-null tenant", () => {
    const { issue } = defineEngine({ instanceGate, storage });

    // @ts-expect-error the backend tenancy has no tenant, so only null is accepted
    issue({ actor: "actor", command: { type: catalogCommands.ledger }, requestId: "request", tenant: { id: "t" } });
  });
});
