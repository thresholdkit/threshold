import {
  applyErrorCodes,
  applyMessageTypes,
  doneStatuses,
  MAX_MIGRATION_NAME_LENGTH,
  MIN_KEY_LENGTH,
  MIN_OP_ID
} from "@thresholdkit/domain";
import { z } from "zod";

import { opSchema } from "./ops";
import {
  STORABLE_TEXT_PATTERN,
  checksumSchema,
  issuePathSchema,
  issueSchema,
  nullableIntSchema,
  opIdSchema
} from "./primitives";

export type ProtocolIssue = z.infer<typeof issueSchema>;

const opEntrySchema = z
  .strictObject({
    // `hashValue` of `op`.
    hash: checksumSchema,
    id: opIdSchema,
    op: opSchema,
    path: z.string()
  })
  .meta({ id: "MigrationOp" });

// Ids must run 1..n in order: the runner addresses ops by position on the stream.
const opsSchema = z.array(opEntrySchema).superRefine((ops, context) => {
  const badIndex = ops.findIndex((entry, index) => entry.id !== index + MIN_OP_ID);

  if (badIndex === -1) {
    return;
  }

  context.addIssue({
    code: "custom",
    message: "Op ids must be 1..n in order within a file.",
    path: [badIndex, "id"]
  });
});

const fileSchema = z
  .strictObject({
    checksum: checksumSchema,
    migration: z.string().min(MIN_KEY_LENGTH).max(MAX_MIGRATION_NAME_LENGTH).regex(STORABLE_TEXT_PATTERN),
    ops: opsSchema
  })
  .meta({ id: "MigrationFile" });

// The file of an execution also carries what the server answered for it in the dry run.
const agreedFileSchema = fileSchema.extend({ agreement: checksumSchema }).meta({ id: "AgreedMigrationFile" });

const realApplyRequestSchema = z
  .strictObject({
    dryRun: z.literal(false),
    expectedHeadVersion: nullableIntSchema,
    files: z.tuple([agreedFileSchema])
  })
  .meta({ id: "RealApplyRequest" });

const dryApplyRequestSchema = z
  .strictObject({
    dryRun: z.literal(true),
    expectedHeadVersion: nullableIntSchema,
    files: z.array(fileSchema).min(1)
  })
  .meta({ id: "DryRunApplyRequest" });

export const applyRequestSchema = z
  .discriminatedUnion("dryRun", [realApplyRequestSchema, dryApplyRequestSchema])
  .meta({ id: "ApplyRequest" });

export type ApplyRequest = z.infer<typeof applyRequestSchema>;

const readySchema = z
  .strictObject({
    headVersion: nullableIntSchema,
    type: z.literal(applyMessageTypes.ready)
  })
  .meta({ id: "ApplyReady" });

const resultSchema = z
  .strictObject({
    id: opIdSchema,
    type: z.literal(applyMessageTypes.result),
    warnings: z.array(issueSchema)
  })
  .meta({ id: "ApplyResult" });

const errorSchema = z
  .strictObject({
    code: z.enum(applyErrorCodes),
    detail: z.string(),
    id: opIdSchema.optional(),
    issues: z.array(issueSchema).optional(),
    path: issuePathSchema.optional(),
    type: z.literal(applyMessageTypes.error)
  })
  .meta({ id: "ApplyError" });

const doneSchema = z
  .strictObject({
    after: nullableIntSchema,
    // Only the server computes it. A client sends it back with the file, and reads nothing from it.
    agreement: checksumSchema,
    before: nullableIntSchema,
    report: z.strictObject({
      durationMs: z.number().nonnegative(),
      ops: z.int().nonnegative()
    }),
    status: z.enum(doneStatuses),
    type: z.literal(applyMessageTypes.done),
    warnings: z.array(issueSchema)
  })
  .meta({ id: "ApplyDone" });

export const applyMessageSchema = z
  .discriminatedUnion("type", [readySchema, resultSchema, errorSchema, doneSchema])
  .meta({ id: "ApplyMessage" });

export type ApplyMessage = z.infer<typeof applyMessageSchema>;
