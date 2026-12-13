import type { InstanceGate } from "@thresholdkit/engine/storagePort";

import { advisoryLockModes, tryTransactionLock } from "./locks/advisoryLocks";
import { openLockKeys } from "./locks/lockRegistry";

export const instanceGate: InstanceGate = {
  tryShared: ({ tx }) => tryTransactionLock({ key: openLockKeys.instanceGate, mode: advisoryLockModes.shared, tx })
};
