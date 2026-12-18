import type { Nullable } from "@thresholdkit/utilities";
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

// Decided from the schema's own kind: instanceof fails across zod copies, and parsing null also accepts nullable schemas.
const isNullSchema = (schema: z.core.$ZodType): schema is z.ZodNull => schema._zod.def.type === "null";

type DefinitionInput<Schema extends z.core.$ZodType<z.core.$brand>> = {
  binding?: Nullable<TenantBinding<z.output<Schema>>>;
  schema: Schema | z.ZodNull;
  scoping?: Nullable<TrackScoping>;
};

export function defineTenancy(definition: { schema: z.ZodNull }): Tenancy<null>;
export function defineTenancy<Schema extends z.core.$ZodType<z.core.$brand>>(
  definition: TenantDefinition<Schema>
): TenantDefinition<Schema>;
export function defineTenancy<Schema extends z.core.$ZodType<z.core.$brand>>(
  definition: DefinitionInput<Schema>
): Tenancy<null> | TenantDefinition<Schema> {
  const { binding, schema, scoping } = definition;

  if (isNullSchema(schema)) {
    if (binding !== undefined || scoping !== undefined) {
      throw new TypeError("A tenancy without a tenant takes no binding and no scoping.");
    }

    return { binding: noTenantBinding, schema, scoping: null };
  }

  if (binding === undefined || binding === null || scoping === undefined || scoping === null) {
    throw new TypeError("A tenancy with a tenant needs a binding and a scoping.");
  }

  return { binding, schema, scoping };
}
