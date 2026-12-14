import { z } from "zod";

import { checksumSchema, nullableIntSchema } from "./primitives";

// Model maps accept only empty objects until the full catalog model is defined.
const emptyModelMapSchema = z.record(z.string(), z.never());

export const catalogResponseSchema = z.strictObject({
  grants: emptyModelMapSchema,
  limits: emptyModelMapSchema,
  namespaces: emptyModelMapSchema,
  plans: emptyModelMapSchema,
  version: nullableIntSchema
});

export const ledgerResponseSchema = z.array(
  z.strictObject({
    catalogVersion: z.int(),
    checksum: checksumSchema,
    name: z.string()
  })
);

export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type LedgerResponse = z.infer<typeof ledgerResponseSchema>;
