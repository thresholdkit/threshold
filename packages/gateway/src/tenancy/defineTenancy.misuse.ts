import { defineTenantBinding, catalogLockKey } from "@thresholdkit/postgres";
import { z } from "zod";

import { separationOf } from "../testing/separation.testUtils";
import { type Tenancy, type TenantSeparation, defineTenancy } from "./defineTenancy";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();
const regionSchema = z
  .strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })
  .readonly()
  .brand<"RegionWorkspace">();
const numericSchema = z.strictObject({ workspaceId: z.number() }).readonly().brand<"Numeric">();
const optionalSchema = z
  .strictObject({ projectId: z.uuid().optional(), workspaceId: z.uuid() })
  .readonly()
  .brand<"Optional">();
const nestedSchema = z
  .strictObject({ workspaceId: z.strictObject({ id: z.uuid() }).readonly() })
  .readonly()
  .brand<"Nested">();
const emptySchema = z.strictObject({}).readonly().brand<"Empty">();
const mixedSchema = z
  .union([z.strictObject({ workspaceId: z.uuid() }), z.strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })])
  .brand<"Mixed">();

const workspaceSeparation = separationOf({ fields: { workspaceId: true } });
const regionSeparation = separationOf({ fields: { regionId: true, workspaceId: true } });

declare const acceptTenancy: (tenancy: Tenancy<z.output<typeof workspaceSchema>>) => void;

// @ts-expect-error a tenancy built by hand with a tenant needs scoping
acceptTenancy({ binding: workspaceSeparation.binding, schema: workspaceSchema, scoping: null });

defineTenancy({
  schema: workspaceSchema,
  separatedBy: {
    // @ts-expect-error a binding that names no tenant is TenantBinding<null>, which a tenant schema refuses
    binding: defineTenantBinding({ bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey }),
    fields: { workspaceId: true },
    scoping: workspaceSeparation.scoping
  }
});
// @ts-expect-error a tenant schema must be branded
defineTenancy({ schema: z.strictObject({ workspaceId: z.uuid() }), separatedBy: workspaceSeparation });
// @ts-expect-error a plain string is not a tenant schema
defineTenancy({ schema: z.string(), separatedBy: workspaceSeparation });
// @ts-expect-error a tenant cannot be nullable
defineTenancy({ schema: workspaceSchema.nullable(), separatedBy: workspaceSeparation });
// @ts-expect-error a null schema takes no separation
defineTenancy({ schema: z.null(), separatedBy: workspaceSeparation });
// @ts-expect-error a tenant schema needs a separation
defineTenancy({ schema: workspaceSchema });
// @ts-expect-error the separation leaves out regionId
defineTenancy({ schema: regionSchema, separatedBy: workspaceSeparation });
// @ts-expect-error a field name is misspelled
defineTenancy({ schema: workspaceSchema, separatedBy: separationOf({ fields: { workspaceID: true } }) });
// @ts-expect-error the separation has a field that the schema does not have
defineTenancy({ schema: workspaceSchema, separatedBy: regionSeparation });
defineTenancy({
  schema: workspaceSchema,
  separatedBy: {
    // @ts-expect-error the binding reads fields that the separation does not list
    binding: regionSeparation.binding,
    fields: { workspaceId: true },
    scoping: workspaceSeparation.scoping
  }
});
// @ts-expect-error a separating field must be a string
defineTenancy({ schema: numericSchema, separatedBy: workspaceSeparation });
defineTenancy({
  schema: optionalSchema,
  // @ts-expect-error an optional field may be absent, so it cannot separate tenants
  separatedBy: separationOf({ fields: { projectId: true, workspaceId: true } })
});
defineTenancy({
  schema: nestedSchema,
  // @ts-expect-error an object field is not a string
  separatedBy: workspaceSeparation
});
// @ts-expect-error the second member of the union has a field that the separation does not list
defineTenancy({ schema: mixedSchema, separatedBy: workspaceSeparation });
// @ts-expect-error the first member of the union lacks a field that the separation names
defineTenancy({ schema: mixedSchema, separatedBy: regionSeparation });
// @ts-expect-error a schema with no field has nothing to separate tenants by
defineTenancy({ schema: emptySchema, separatedBy: workspaceSeparation });
// @ts-expect-error a separation with no field separates nothing
defineTenancy({ schema: workspaceSchema, separatedBy: separationOf({ fields: {} }) });

export const missingKey = {
  binding: regionSeparation.binding,
  // @ts-expect-error the record of an annotated separation lacks workspaceId
  fields: { regionId: true },
  scoping: regionSeparation.scoping
} as const satisfies TenantSeparation<"regionId" | "workspaceId">;
