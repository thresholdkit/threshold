import type { UnionOf } from "@thresholdkit/utilities";

import { catalogCommands, catalogReadErrorCodes, FIRST_CATALOG_VERSION } from "@thresholdkit/engine";
import {
  applyMessageSchema,
  applyRequestSchema,
  catalogResponseSchema,
  ledgerResponseSchema
} from "@thresholdkit/migration-protocol";
import { z } from "zod";

import type { ErrorDefinition } from "../errors/defineErrors";

import { commandErrors } from "../requests/commandErrors";

type CatalogCommand = UnionOf<typeof catalogCommands>;

type Operation<Command extends CatalogCommand = CatalogCommand> = {
  command: Command;
  errors: readonly ErrorDefinition[];
  summary: string;
} & ({ body: z.core.$ZodType; line: z.core.$ZodType } | { query: z.ZodObject; response: z.core.$ZodType });

type Operations = { [Name in keyof typeof catalogCommands]: Operation<(typeof catalogCommands)[Name]> };

// Types one operation, as `defineAction` types an action: what it declares is kept as it is written.
const defineCatalogOperation = <const Definition extends Operation>(definition: Definition): Definition => definition;

// What a request of each catalog command holds and answers. They run engine commands rather than actions, so they say
// here what an action says of itself.
export const catalogOperations = {
  apply: defineCatalogOperation({
    body: applyRequestSchema,
    command: catalogCommands.apply,
    // An apply that has started answers its errors as lines of the stream.
    errors: [],
    // One line of the stream.
    line: applyMessageSchema,
    summary: "Applies migrations to the catalog, or checks them in a dry run."
  }),
  ledger: defineCatalogOperation({
    command: catalogCommands.ledger,
    errors: [],
    query: z.strictObject({}),
    response: ledgerResponseSchema,
    summary: "Lists the applied migrations, the oldest first."
  }),
  read: defineCatalogOperation({
    command: catalogCommands.read,
    // The engine's `unauthorized_call` is not here: the Door issues every call that it runs, so it would be a fault of
    // the server, answered as one.
    errors: [commandErrors[catalogReadErrorCodes.versionNotFound]],
    // Whether the catalog has the version is for the read to say.
    query: z.strictObject({
      version: z.coerce
        .number()
        .int()
        .min(FIRST_CATALOG_VERSION)
        .optional()
        .meta({
          description: "The catalog version to read. Without it the newest one.",
          examples: [FIRST_CATALOG_VERSION]
        })
    }),
    response: catalogResponseSchema,
    summary: "Reads the plans, limits, grants and namespaces of the catalog."
  })
} satisfies Operations;
