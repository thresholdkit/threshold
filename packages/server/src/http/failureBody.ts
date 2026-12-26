import { z } from "zod";

import type { FieldPath } from "./inputRefusal";

// The names of the fields and the places in lists on the way to one field.
const fieldPath = z.array(z.union([z.string(), z.number()])).meta({ id: "FieldPath" });

// The body of every answer that is not a success.
const failureBodySchema = z.strictObject({
  code: z.string().meta({ description: "What the error is told by." }),
  fields: z.array(fieldPath).optional().meta({
    description:
      "With `invalid_input`: the path of each refused field, never its value. Empty when the body as a whole is refused."
  }),
  message: z.string().meta({ description: "The summary of the error, a fixed sentence." }),
  reason: z.string().optional().meta({ description: "With `admission_denied`: which rule refused the request." }),
  requestId: z.string().meta({ description: "The id of the request, as in `Threshold-Request-Id`." }),
  supportedVersions: z.array(z.string()).optional().meta({
    description: "With `unsupported_api_version`: the versions of the API that the server has."
  })
});

export type FailureBody = Omit<z.infer<typeof failureBodySchema>, "fields"> & { fields?: readonly FieldPath[] };
