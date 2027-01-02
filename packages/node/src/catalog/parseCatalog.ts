import type { Nullable } from "@thresholdkit/utilities";

import { grantTypes, numberValueTypes } from "@thresholdkit/domain";
import { z } from "zod";

import type { StructureGrant } from "../structure/structure";

// Not the strict schemas of the protocol: a later server adds fields, fills the other maps and knows more kinds of
// grant, and this client still has to read it.
const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

// Not `z.record`, which drops a grant named `__proto__`.
const catalogSchema = z.object({
  grants: z.custom<object>(isObject),
  version: z.int().nullable()
});

const optionsSchema = z.array(z.string());

const grantSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(grantTypes.boolean) }),
  z.object({
    max: z.number().nullable(),
    min: z.number().nullable(),
    type: z.literal(grantTypes.number),
    valueType: z.enum(numberValueTypes)
  }),
  z.object({ options: optionsSchema, type: z.literal(grantTypes.enum) }),
  z.object({ options: optionsSchema, type: z.literal(grantTypes.enumSet) })
]) satisfies z.ZodType<StructureGrant>;

/**
 * The grants by their key, null for one that this client cannot read, so that the others are still read. Null as a
 * whole when the body is no catalog.
 */
export const parseCatalog = (body: unknown): Nullable<ReadonlyMap<string, Nullable<StructureGrant>>> => {
  const catalog = catalogSchema.safeParse(body);

  if (!catalog.success) {
    return null;
  }

  return new Map(
    Object.entries(catalog.data.grants).map(([key, value]) => [key, grantSchema.safeParse(value).data ?? null])
  );
};
