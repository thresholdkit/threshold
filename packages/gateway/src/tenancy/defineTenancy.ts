import type { z } from "zod";

import { type TenantBinding, type TrackScoping, catalogLockKey } from "@thresholdkit/postgres";

export type Tenancy<TenantRef> = {
  binding: TenantBinding<TenantRef>;
  schema: z.core.$ZodType<TenantRef>;
  scoping: [TenantRef] extends [null] ? null : TrackScoping;
};

export type TenantRefOf<Definition extends { schema: z.core.$ZodType }> = z.output<Definition["schema"]>;

// z.core.$ZodType, not z.ZodType: the latter rejects branded schemas because its output lacks the brand.
type TenantDefinition<Schema extends z.core.$ZodType<z.core.$brand>> = {
  binding: TenantBinding<z.output<Schema>>;
  schema: Schema;
  scoping: TrackScoping;
};

const noTenantBinding: TenantBinding<null> = { bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey };

export function defineTenancy(definition: { schema: z.ZodNull }): Tenancy<null>;
export function defineTenancy<Schema extends z.core.$ZodType<z.core.$brand>>(
  definition: TenantDefinition<Schema>
): TenantDefinition<Schema>;
export function defineTenancy<Schema extends z.core.$ZodType<z.core.$brand>>(
  definition: { schema: z.ZodNull } | TenantDefinition<Schema>
): Tenancy<null> | TenantDefinition<Schema> {
  if ("scoping" in definition) {
    return definition;
  }

  // Only a cast gets here with a real tenant; without this it would run unscoped.
  if (!definition.schema.safeParse(null).success) {
    throw new TypeError("A tenancy with a tenant needs a binding and a scoping.");
  }

  return { binding: noTenantBinding, schema: definition.schema, scoping: null };
}
