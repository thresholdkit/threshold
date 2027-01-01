import type { Nullable } from "@thresholdkit/utilities";
import type { z } from "zod";

import { type TenantBinding, type TrackScoping, catalogLockKey } from "@thresholdkit/postgres";

import type { SeparationFits } from "./separationFit";

export type Tenancy<TenantRef> = {
  binding: TenantBinding<TenantRef>;
  schema: z.core.$ZodType<TenantRef>;
  scoping: [TenantRef] extends [null] ? null : TrackScoping;
};

export type TenantRefOf<Definition extends { schema: z.core.$ZodType }> = z.output<Definition["schema"]>;

// How tenants are kept apart: the binding, the record of tenant fields (`fields`), and the track scoping.
// The compiler checks `fields` against the schema and refuses a binding that needs a field `fields` does not list.
// It cannot see a binding that ignores a listed field, so build `fields` and `binding` from one source.
// NoInfer on the binding: `fields` alone sets Field, so a binding typed for other fields fails to match.
export type TenantSeparation<Field extends string> = {
  binding: TenantBinding<Readonly<Record<NoInfer<Field>, string>>>;
  fields: Readonly<Record<Field, true>>;
  scoping: TrackScoping;
};

// z.core.$ZodType, not z.ZodType: the latter rejects branded schemas because its output lacks the brand.
type TenantSchema = z.core.$ZodType<z.core.$brand>;

type TenantDefinition<Schema extends TenantSchema, SeparatingField extends string> = {
  schema: Schema;
  separatedBy: TenantSeparation<SeparatingField> & SeparationFits<z.output<Schema>, NoInfer<SeparatingField>>;
};

/** What `defineTenancy` gives for a schema with tenants. It has a name so that a package can export the result. */
export type SeparatedTenancy<Schema extends TenantSchema> = Pick<Tenancy<z.output<Schema>>, "binding"> & {
  schema: Schema;
  scoping: TrackScoping;
};

const noTenantBinding: TenantBinding<null> = { bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey };

// Decided from the schema's own kind: instanceof fails across zod copies, and parsing null also accepts nullable schemas.
const isNullSchema = (schema: z.core.$ZodType): schema is z.ZodNull => schema._zod.def.type === "null";

type DefinitionInput<Schema extends TenantSchema> = {
  schema: Schema | z.ZodNull;
  separatedBy?: Nullable<TenantSeparation<string>>;
};

export function defineTenancy(definition: { schema: z.ZodNull }): Tenancy<null>;
export function defineTenancy<Schema extends TenantSchema, const SeparatingField extends string>(
  definition: TenantDefinition<Schema, SeparatingField>
): SeparatedTenancy<Schema>;
export function defineTenancy<Schema extends TenantSchema>(
  definition: DefinitionInput<Schema>
): Tenancy<null> | SeparatedTenancy<Schema> {
  const { schema, separatedBy } = definition;

  if (isNullSchema(schema)) {
    if (separatedBy !== undefined) {
      throw new TypeError("A tenancy without a tenant takes no separatedBy.");
    }

    return { binding: noTenantBinding, schema, scoping: null };
  }

  if (separatedBy === undefined || separatedBy === null) {
    throw new TypeError("A tenancy with a tenant needs a separatedBy that says how its tenants are kept apart.");
  }

  return { binding: separatedBy.binding, schema, scoping: separatedBy.scoping };
}
