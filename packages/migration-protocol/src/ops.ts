import { opDefinitions, opNames } from "@thresholdkit/domain";
import { z } from "zod";

// Op bodies are not validated yet; looseObject keeps their keys.
export const opSchema = z
  .discriminatedUnion("definition", [
    z.looseObject({ definition: z.literal(opDefinitions.grant), op: z.enum(opNames.grant) }),
    z.looseObject({ definition: z.literal(opDefinitions.limit), op: z.enum(opNames.limit) }),
    z.looseObject({ definition: z.literal(opDefinitions.namespace), op: z.enum(opNames.namespace) }),
    z.looseObject({ definition: z.literal(opDefinitions.plan), op: z.enum(opNames.plan) })
  ])
  .meta({ id: "Op" });

export type Op = z.infer<typeof opSchema>;
