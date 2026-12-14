import type { InstanceGate } from "@thresholdkit/engine/storagePort";

import { advisoryLockModes, tryTransactionLock } from "./advisoryLocks";
import { instanceGateLockKey } from "./lockRegistry";

export const instanceGate: InstanceGate = {
  tryShared: ({ tx }) => tryTransactionLock({ key: instanceGateLockKey, mode: advisoryLockModes.shared, tx })
};
