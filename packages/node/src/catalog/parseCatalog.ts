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

type ParsedCatalog = {
  /** The grants by their key, null for one that this client cannot read, so that the others are still read. */
  grants: ReadonlyMap<string, Nullable<StructureGrant>>;
  version: Nullable<number>;
};

/** Null when the body is no catalog. */
export const parseCatalog = (body: unknown): Nullable<ParsedCatalog> => {
  const catalog = catalogSchema.safeParse(body);

  if (!catalog.success) {
    return null;
  }

  const { grants, version } = catalog.data;

  return {
    grants: new Map(Object.entries(grants).map(([key, value]) => [key, grantSchema.safeParse(value).data ?? null])),
    version
  };
};
