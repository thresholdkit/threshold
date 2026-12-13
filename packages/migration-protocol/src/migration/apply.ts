import { applyErrorCodes, applyMessageTypes, doneStatuses } from "@thresholdkit/domain/applyMessages";
import { MAX_MIGRATION_NAME_LENGTH, MIN_KEY_LENGTH, MIN_OP_ID } from "@thresholdkit/domain/ledger";
import { z } from "zod";

import { opSchema } from "./ops";
import { checksumSchema, issuePathSchema, issueSchema, nullableIntSchema } from "./primitives";

export type ProtocolIssue = z.infer<typeof issueSchema>;

const opEntrySchema = z.strictObject({
  id: z.int().min(MIN_OP_ID),
  op: opSchema,
  path: z.string()
});

const fileSchema = z
  .strictObject({
    checksum: checksumSchema,
    migration: z.string().min(MIN_KEY_LENGTH).max(MAX_MIGRATION_NAME_LENGTH),
    ops: z.array(opEntrySchema)
  })
  .superRefine((file, context) => {
    const badIndex = file.ops.findIndex((entry, index) => entry.id !== index + MIN_OP_ID);

    if (badIndex === -1) {
      return;
    }

    context.addIssue({
      code: "custom",
      message: "Op ids must be 1..n in order within a file.",
      path: ["ops", badIndex, "id"]
    });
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
  id: z.int().min(MIN_OP_ID),
  type: z.literal(applyMessageTypes.result),
  warnings: z.array(issueSchema)
});

const errorSchema = z.strictObject({
  code: z.enum(applyErrorCodes),
  detail: z.string(),
  id: z.int().min(MIN_OP_ID).optional(),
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
