import { applyErrorCodes, applyMessageTypes, doneStatuses } from "@thresholdkit/domain/applyMessages";
import { MAX_MIGRATION_NAME_LENGTH, MIN_KEY_LENGTH } from "@thresholdkit/domain/ledger";
import { z } from "zod";

import { opSchema } from "./ops";
import { checksumSchema, issuePathSchema, issueSchema, nullableIntSchema, opIdSchema } from "./primitives";

export type ProtocolIssue = z.infer<typeof issueSchema>;

// An op's id on the apply stream is its 1-based position in `ops`.
const opEntrySchema = z.strictObject({
  op: opSchema,
  path: z.string()
});

const fileSchema = z.strictObject({
  checksum: checksumSchema,
  migration: z.string().min(MIN_KEY_LENGTH).max(MAX_MIGRATION_NAME_LENGTH),
  ops: z.array(opEntrySchema)
});

const realApplyRequestSchema = z.strictObject({
  dryRun: z.literal(false),
  expectedHeadVersion: nullableIntSchema,
  files: z.tuple([fileSchema])
});

const dryApplyRequestSchema = z.strictObject({
  dryRun: z.literal(true),
  expectedHeadVersion: nullableIntSchema,
  files: z.array(fileSchema).min(1)
});

export const applyRequestSchema = z.discriminatedUnion("dryRun", [realApplyRequestSchema, dryApplyRequestSchema]);

export type ApplyRequest = z.infer<typeof applyRequestSchema>;

const readySchema = z.strictObject({
  headVersion: nullableIntSchema,
  type: z.literal(applyMessageTypes.ready)
});

const resultSchema = z.strictObject({
  id: opIdSchema,
  type: z.literal(applyMessageTypes.result),
  warnings: z.array(issueSchema)
});

const errorSchema = z.strictObject({
  code: z.enum(applyErrorCodes),
  detail: z.string(),
  id: opIdSchema.optional(),
  issues: z.array(issueSchema).optional(),
  path: issuePathSchema.optional(),
  type: z.literal(applyMessageTypes.error)
});

const doneSchema = z.strictObject({
  after: nullableIntSchema,
  before: nullableIntSchema,
  report: z.strictObject({
    durationMs: z.number().nonnegative(),
    ops: z.int().nonnegative()
  }),
  status: z.enum(doneStatuses),
  type: z.literal(applyMessageTypes.done),
  warnings: z.array(issueSchema)
});

export const applyMessageSchema = z.discriminatedUnion("type", [readySchema, resultSchema, errorSchema, doneSchema]);

export type ApplyMessage = z.infer<typeof applyMessageSchema>;
