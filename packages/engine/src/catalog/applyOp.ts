import type { ApplyMessage, Op, ProtocolIssue } from "@thresholdkit/migration-protocol";

import { type FailureOutput, type SuccessOutput, ok } from "@thresholdkit/utilities";

import type { CatalogModel } from "./readCatalogModel";

// What an `error` message says of a refused operation, without the id that the apply knows.
type OpRefusal = Omit<Extract<ApplyMessage, { type: "error" }>, "type" | "id">;

export type ApplyOp = (a: {
  catalog: CatalogModel;
  op: Op;
}) => SuccessOutput<{ catalog: CatalogModel; warnings: ProtocolIssue[] }> | FailureOutput<OpRefusal>;

// No operation is applied yet: each is accepted and leaves the catalog as it is.
export const applyOp: ApplyOp = ({ catalog }) => ok({ catalog, warnings: [] });
