import { MAX_OP_DEPTH, opDefinitions, opNames } from "@thresholdkit/domain";
import { z } from "zod";

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

// Level by level rather than by recursion, which would overflow on the input it is here to refuse. A level holds each
// object once, so shared and cyclic references stay cheap.
const isWithinDepth = (value: unknown) => {
  let level = [value].filter(isObject);

  for (let depth = 0; depth < MAX_OP_DEPTH && level.length > 0; depth += 1) {
    level = [...new Set(level.flatMap((entry) => Object.values(entry).filter(isObject)))];
  }

  return level.length === 0;
};

// Op bodies are not validated yet; looseObject keeps their keys.
export const opSchema = z
  .discriminatedUnion("definition", [
    z.looseObject({ definition: z.literal(opDefinitions.grant), op: z.enum(opNames.grant) }),
    z.looseObject({ definition: z.literal(opDefinitions.limit), op: z.enum(opNames.limit) }),
    z.looseObject({ definition: z.literal(opDefinitions.namespace), op: z.enum(opNames.namespace) }),
    z.looseObject({ definition: z.literal(opDefinitions.plan), op: z.enum(opNames.plan) })
  ])
  .refine(isWithinDepth, { message: `An op nests at most ${MAX_OP_DEPTH} levels.` });

export type Op = z.infer<typeof opSchema>;
