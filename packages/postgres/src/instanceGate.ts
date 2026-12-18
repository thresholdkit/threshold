import type { InstanceGate } from "@thresholdkit/engine";

import { advisoryLockModes, tryTransactionLock } from "./advisoryLocks";
import { instanceGateLockKey } from "./constantLockKeys";

export const instanceGate: InstanceGate = {
  tryShared: ({ tx }) => tryTransactionLock({ key: instanceGateLockKey, mode: advisoryLockModes.shared, tx })
};
