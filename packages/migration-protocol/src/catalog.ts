import { grantTypes, numberValueTypes } from "@thresholdkit/domain";
import { z } from "zod";

import { checksumSchema, nullableIntSchema } from "./primitives";

// Limits, namespaces and plans accept only empty objects until their model is defined.
const emptyModelMapSchema = z.record(z.string(), z.never());

const booleanGrantSchema = z.strictObject({ type: z.literal(grantTypes.boolean) });

const numberGrantSchema = z.strictObject({
  max: z.number().nullable(),
  min: z.number().nullable(),
  type: z.literal(grantTypes.number),
  valueType: z.enum(numberValueTypes)
});

const enumGrantSchema = z.strictObject({
  options: z.array(z.string()),
  type: z.literal(grantTypes.enum)
});

const enumSetGrantSchema = z.strictObject({
  options: z.array(z.string()),
  type: z.literal(grantTypes.enumSet)
});

export const catalogGrantSchema = z
  .discriminatedUnion("type", [booleanGrantSchema, numberGrantSchema, enumGrantSchema, enumSetGrantSchema])
  .meta({ id: "Grant" });

export const catalogResponseSchema = z
  .strictObject({
    grants: z.record(z.string(), catalogGrantSchema),
    limits: emptyModelMapSchema,
    namespaces: emptyModelMapSchema,
    plans: emptyModelMapSchema,
    version: nullableIntSchema
  })
  .meta({ id: "Catalog" });

const appliedMigrationSchema = z
  .strictObject({
    catalogVersion: z.int(),
    checksum: checksumSchema,
    name: z.string()
  })
  .meta({ id: "AppliedMigration" });

export const ledgerResponseSchema = z.array(appliedMigrationSchema).meta({ id: "Ledger" });

export type CatalogGrant = z.infer<typeof catalogGrantSchema>;
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type LedgerResponse = z.infer<typeof ledgerResponseSchema>;
