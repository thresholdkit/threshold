import type { RoutedAction } from "@thresholdkit/routes";
import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";

import { catalogCommands, catalogReadErrorCodes, FIRST_CATALOG_VERSION } from "@thresholdkit/engine";
import {
  applyMessageSchema,
  applyRequestSchema,
  catalogResponseSchema,
  ledgerResponseSchema
} from "@thresholdkit/migration-protocol";
import { z } from "zod";

import type { ErrorDefinition } from "../errors/defineErrors";

import { commandPolicies } from "../authorization/commandPolicies";
import { commandErrors } from "../requests/commandErrors";

type CatalogCommand = UnionOf<typeof catalogCommands>;

// An operation is what a router reads of an action, with the errors that it can answer. The engine runs it as a command.
type Operation<Name extends CatalogCommand = CatalogCommand> = RoutedAction & {
  errors: ReadonlyList<ErrorDefinition>;
  name: Name;
  summary: string;
};

type Operations = { [Name in keyof typeof catalogCommands]: Operation<(typeof catalogCommands)[Name]> };

// Types one operation, as `defineAction` types an action: what it declares is kept as it is written.
const defineCatalogOperation = <const Definition extends Operation>(definition: Definition): Definition => definition;

// What a request of each catalog command holds, answers and can fail with. They run engine commands rather than actions,
// so they say here what an action says of itself. Their policies, and with them their classes, are in `commandPolicies`.
export const catalogOperations = {
  apply: defineCatalogOperation({
    class: commandPolicies[catalogCommands.apply].class,
    // An apply that has started answers its errors as lines of the stream.
    errors: [],
    input: applyRequestSchema,
    name: catalogCommands.apply,
    // The answer is a stream, and this is what one line of it holds.
    output: applyMessageSchema,
    summary: "Applies migrations to the catalog, or checks them in a dry run."
  }),
  ledger: defineCatalogOperation({
    class: commandPolicies[catalogCommands.ledger].class,
    errors: [],
    input: z.strictObject({}),
    name: catalogCommands.ledger,
    output: ledgerResponseSchema,
    summary: "Lists the applied migrations, the oldest first."
  }),
  read: defineCatalogOperation({
    class: commandPolicies[catalogCommands.read].class,
    // The engine's `unauthorized_call` is not here: the Door issues every call that it runs, so it would be a fault of
    // the server, answered as one.
    errors: [commandErrors[catalogReadErrorCodes.versionNotFound]],
    // Whether the catalog has the version is for the read to say.
    input: z.strictObject({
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
    name: catalogCommands.read,
    output: catalogResponseSchema,
    summary: "Reads the plans, limits, grants and namespaces of the catalog."
  })
} satisfies Operations;

export type CatalogOperation = UnionOf<typeof catalogOperations>;
