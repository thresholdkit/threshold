import type { Refused } from "@thresholdkit/utilities";

import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import type { SeparationFits } from "./separationFit";

import { separationOf } from "../testing/separation.testUtils";
import { type Tenancy, type TenantRefOf, defineTenancy } from "./defineTenancy";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();
const regionSchema = z
  .strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })
  .readonly()
  .brand<"RegionWorkspace">();
const mixedSchema = z
  .union([z.strictObject({ workspaceId: z.uuid() }), z.strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })])
  .brand<"Mixed">();

type WorkspaceRef = z.output<typeof workspaceSchema>;
type RegionRef = z.output<typeof regionSchema>;
type MixedRef = z.output<typeof mixedSchema>;

// Each schema gives its own tenant reference.
const none = defineTenancy({ schema: z.null() });
const one = defineTenancy({ schema: workspaceSchema, separatedBy: separationOf({ fields: { workspaceId: true } }) });
const two = defineTenancy({
  schema: regionSchema,
  separatedBy: separationOf({ fields: { regionId: true, workspaceId: true } })
});

expectTypeOf<TenantRefOf<typeof none>>().toEqualTypeOf<null>();
expectTypeOf<TenantRefOf<typeof one>>().toEqualTypeOf<WorkspaceRef>();
expectTypeOf<TenantRefOf<typeof two>>().toEqualTypeOf<RegionRef>();
expectTypeOf(none).toEqualTypeOf<Tenancy<null>>();

// The refusal messages name the field.
expectTypeOf<SeparationFits<WorkspaceRef, "workspaceId">>().toEqualTypeOf<unknown>();
expectTypeOf<SeparationFits<RegionRef, "workspaceId">>().toEqualTypeOf<
  Refused<"separatedBy leaves out the schema field regionId">
>();
expectTypeOf<SeparationFits<WorkspaceRef, "workspaceId" | "regionId">>().toEqualTypeOf<
  Refused<"separatedBy names regionId, which the schema does not have">
>();
expectTypeOf<SeparationFits<{ workspaceId: number }, "workspaceId">>().toEqualTypeOf<
  Refused<"the schema field workspaceId must be a required string to separate tenants">
>();
expectTypeOf<SeparationFits<MixedRef, "workspaceId">>().toEqualTypeOf<
  Refused<"separatedBy leaves out the schema field regionId">
>();
expectTypeOf<SeparationFits<Record<never, never>, "workspaceId">>().toEqualTypeOf<
  Refused<"the schema has no field to separate tenants by">
>();
