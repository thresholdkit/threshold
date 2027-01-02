import type { Op } from "@thresholdkit/migration-protocol";

import { opDefinitions, opNames } from "@thresholdkit/domain";
import { match } from "ts-pattern";

import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

import { writeGrantCreate, writeGrantRename } from "./writeGrantOps";

export const writeOp = ({ op, tx, version }: { op: Op; tx: TenantTransaction<EngineDB>; version: number }) =>
  match(op)
    .with({ definition: opDefinitions.grant, op: opNames.grant.create }, (create) =>
      writeGrantCreate({ op: create, tx, version })
    )
    .with({ definition: opDefinitions.grant, op: opNames.grant.rename }, (rename) =>
      writeGrantRename({ op: rename, tx, version })
    )
    .exhaustive();
