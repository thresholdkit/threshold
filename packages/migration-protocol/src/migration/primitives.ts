import { pathSegmentKinds } from "@thresholdkit/domain/catalogPaths";
import { MAX_KEY_LENGTH, MIN_KEY_LENGTH, MIN_OP_ID } from "@thresholdkit/domain/ledger";
import { z } from "zod";

const CHECKSUM_PATTERN = /^[0-9a-f]{64}$/;

const issueParamSchema = z.union([z.string(), z.number()]);

export const keySchema = z.string().min(MIN_KEY_LENGTH).max(MAX_KEY_LENGTH);

export const checksumSchema = z.string().regex(CHECKSUM_PATTERN);

export const issuePathSchema = z.array(
  z.strictObject({
    key: keySchema,
    kind: z.enum(pathSegmentKinds)
  })
);

export const issueSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  opId: z.int().min(MIN_OP_ID).optional(),
  params: z.record(z.string(), issueParamSchema),
  path: issuePathSchema
});

export const nullableIntSchema = z.int().nullable();

export type IssuePath = z.infer<typeof issuePathSchema>;
