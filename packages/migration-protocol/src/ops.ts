import { grantTypes, numberValueTypes, opDefinitions, opNames } from "@thresholdkit/domain";
import { z } from "zod";

import { STORABLE_TEXT_PATTERN, keySchema } from "./primitives";

// These check the shape only. The engine checks the contents, so that a refusal carries issue codes.
const optionsSchema = z.array(z.string());

export const grantSpecSchema = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal(grantTypes.boolean) }),
    z.strictObject({
      max: z.number().optional(),
      min: z.number().optional(),
      type: z.literal(grantTypes.number),
      valueType: z.enum(numberValueTypes)
    }),
    z.strictObject({ options: optionsSchema, type: z.literal(grantTypes.enum) }),
    z.strictObject({ options: optionsSchema, type: z.literal(grantTypes.enumSet) })
  ])
  .meta({ id: "GrantSpec" });

const grantOpSchema = z.discriminatedUnion("op", [
  z.strictObject({
    definition: z.literal(opDefinitions.grant),
    description: z.string().regex(STORABLE_TEXT_PATTERN).optional(),
    key: keySchema,
    op: z.literal(opNames.grant.create),
    spec: grantSpecSchema
  })
]);

export const opSchema = z.discriminatedUnion("definition", [grantOpSchema]).meta({ id: "Op" });

export type GrantSpec = z.infer<typeof grantSpecSchema>;
export type Op = z.infer<typeof opSchema>;
