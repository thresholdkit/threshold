import { z } from "zod";

// The answers that more than one set of actions gives. The `id` names the component in the API document.
export const scopeSchema = z
  .object({
    id: z.string().meta({ description: "The id of the scope." }),
    kind: z.string().meta({ description: "The kind of the scope." })
  })
  .meta({ id: "Scope" });

export const emptyAnswerSchema = z.object({}).meta({ id: "Empty" });
