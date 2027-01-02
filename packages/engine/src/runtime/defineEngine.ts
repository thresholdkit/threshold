import type { Engine } from "./engine";
import type { EngineStorage, InstanceGate } from "./storagePort";

import { createApply } from "../apply/createApply";
import { createKyselyApplyStore } from "../apply/kyselyApplyStore";
import { applyOp } from "../catalog/applyOp";
import { catalogCommandHandlers } from "../catalog/catalogCommandHandlers";
import { createDispatcher } from "../dispatch/createDispatcher";
import { createIssuer } from "../dispatch/createIssuer";

export const defineEngine = <TenantRef>({
  instanceGate,
  storage
}: {
  instanceGate: InstanceGate;
  storage: EngineStorage<TenantRef>;
}) => {
  const { isIssued, issue } = createIssuer<TenantRef>();
  const { run } = createDispatcher({ handlers: catalogCommandHandlers, isIssued, storage });
  const apply = createApply({
    applyOp,
    isIssued,
    openStore: (tx) => createKyselyApplyStore({ instanceGate, tx }),
    storage
  });
  const engine: Engine<TenantRef> = { apply, run };

  return { engine, issue };
};
