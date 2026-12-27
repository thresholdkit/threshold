import { z } from "zod";

import { checksumSchema, nullableIntSchema } from "./primitives";

// Model maps accept only empty objects until the full catalog model is defined.
const emptyModelMapSchema = z.record(z.string(), z.never());

export const catalogResponseSchema = z
  .strictObject({
    grants: emptyModelMapSchema,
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

export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type LedgerResponse = z.infer<typeof ledgerResponseSchema>;
