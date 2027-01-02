import { pathSegmentKinds, MAX_KEY_LENGTH, MIN_KEY_LENGTH, MIN_OP_ID } from "@thresholdkit/domain";
import { z } from "zod";

const CHECKSUM_HEX_LENGTH = 64;

const CHECKSUM_PATTERN = new RegExp(`^[0-9a-f]{${CHECKSUM_HEX_LENGTH}}$`);

// PostgreSQL text holds no NUL, and half a surrogate pair is stored as U+FFFD, so a retry would not find the name.
export const STORABLE_TEXT_PATTERN = /^[^\0\p{Surrogate}]*$/u;

const issueParamSchema = z.union([z.string(), z.number()]);

export const keySchema = z.string().min(MIN_KEY_LENGTH).max(MAX_KEY_LENGTH);

export const opIdSchema = z.int().min(MIN_OP_ID);

export const checksumSchema = z.string().regex(CHECKSUM_PATTERN).meta({ id: "Checksum" });

export const issuePathSchema = z
  .array(
    z.strictObject({
      key: keySchema,
      kind: z.enum(pathSegmentKinds)
    })
  )
  .meta({ id: "IssuePath" });

export const issueSchema = z
  .strictObject({
    code: z.string(),
    message: z.string(),
    opId: opIdSchema.optional(),
    params: z.record(z.string(), issueParamSchema),
    path: issuePathSchema
  })
  .meta({ id: "Issue" });

export const nullableIntSchema = z.int().nullable();

export type IssuePath = z.infer<typeof issuePathSchema>;
