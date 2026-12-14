import { opDefinitions, opNames } from "@thresholdkit/domain/catalogPaths";
import { z } from "zod";

// Op bodies are validated from M2; looseObject keeps their keys until then.
export const opSchema = z.discriminatedUnion("definition", [
  z.looseObject({ definition: z.literal(opDefinitions.grant), op: z.enum([opNames.create, opNames.rename]) }),
  z.looseObject({ definition: z.literal(opDefinitions.limit), op: z.enum([opNames.create, opNames.rename]) }),
  z.looseObject({
    definition: z.literal(opDefinitions.namespace),
    op: z.enum([opNames.create, opNames.edit, opNames.rename])
  }),
  z.looseObject({ definition: z.literal(opDefinitions.plan), op: z.literal(opNames.create) })
]);

export type Op = z.infer<typeof opSchema>;
