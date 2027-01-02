import type { ApplyMessage, Op, ProtocolIssue } from "@thresholdkit/migration-protocol";

import { opDefinitions, opNames } from "@thresholdkit/domain";
import { type FailureOutput, type SuccessOutput } from "@thresholdkit/utilities";
import { match } from "ts-pattern";

import type { CatalogModel } from "./readCatalogModel";

import { applyGrantCreate, applyGrantRename } from "./applyGrantOps";

// What an `error` message says of a refused operation, without the id that the apply knows.
type OpRefusal = Omit<Extract<ApplyMessage, { type: "error" }>, "type" | "id">;

export type ApplyOpResult =
  | SuccessOutput<{ catalog: CatalogModel; warnings: ProtocolIssue[] }>
  | FailureOutput<OpRefusal>;

export type ApplyOp = (a: { catalog: CatalogModel; op: Op }) => ApplyOpResult;

export const applyOp: ApplyOp = ({ catalog, op }) =>
  match(op)
    .returnType<ApplyOpResult>()
    .with({ definition: opDefinitions.grant, op: opNames.grant.create }, (create) =>
      applyGrantCreate({ catalog, op: create })
    )
    .with({ definition: opDefinitions.grant, op: opNames.grant.rename }, (rename) =>
      applyGrantRename({ catalog, op: rename })
    )
    .exhaustive();
