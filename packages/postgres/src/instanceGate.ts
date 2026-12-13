import type { InstanceGate } from "@thresholdkit/engine/storagePort";

import { advisoryLockModes, tryTransactionLock } from "./locks/advisoryLocks";
import { instanceGateLockKey } from "./locks/lockRegistry";

export const instanceGate: InstanceGate = {
  tryShared: ({ tx }) => tryTransactionLock({ key: instanceGateLockKey, mode: advisoryLockModes.shared, tx })
};
