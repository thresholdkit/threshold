import { defineTenancy, defineThresholdComposition, defineThresholdModule, instanceOnly } from "@thresholdkit/gateway";
import { catalogLockKey } from "@thresholdkit/postgres";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { composition } from "./composition";
import { tenancy } from "./tenancy";

const WORKSPACE_FIXTURE_SCHEMA = "workspace_fixture";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();

// A tenancy with tenants, so its tenant reference is not the app's null.
const workspaceTenancy = defineTenancy({
  schema: workspaceSchema,
  separatedBy: {
    binding: { bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey },
    fields: { workspaceId: true },
    scoping: {
      track: {
        name: "workspace_fixture",
        provider: { getMigrations: async () => ({}) },
        schema: WORKSPACE_FIXTURE_SCHEMA,
        tenancy: "instance"
      },
      wrapMigrations: (provider) => provider
    }
  }
});

const workspaceModule = defineThresholdModule({ name: "workspaces", scopeKinds: ["instance", "workspace"] });

describe("the app composition", () => {
  it("declares no modules, the instance-only structure and the app tenancy", () => {
    expect(composition.modules).toStrictEqual([]);
    expect(composition.structure).toBe(instanceOnly);
    expect(composition.tenancy).toBe(tenancy);
  });
});

describe("defineThresholdComposition refuses what the app's structure cannot hold", () => {
  it("refuses a module with a scope kind the instance-only structure lacks", () => {
    const refused = () => {
      // @ts-expect-error a module uses a scope kind the structure does not have
      defineThresholdComposition({ modules: [workspaceModule], structure: instanceOnly, tenancy });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a tenancy with another tenant type", () => {
    const refused = () => {
      // @ts-expect-error the structure and the tenancy use different tenant references
      defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy: workspaceTenancy });
    };

    expect(refused).toBeTypeOf("function");
  });
});
