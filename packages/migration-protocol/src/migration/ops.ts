import { opDefinitions, opNames } from "@thresholdkit/domain/catalogPaths";
import { z } from "zod";

// Envelope only: the op body is not validated yet, so each op keeps its extra keys.
export const opSchema = z.looseObject({
  definition: z.enum(opDefinitions),
  op: z.enum(opNames)
});

export type Op = z.infer<typeof opSchema>;
