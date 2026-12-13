import type { InstanceGate } from "@thresholdkit/engine/storagePort";

import { advisoryLockModes, tryTransactionLock } from "./locks/advisoryLocks";
import { lockClasses } from "./locks/lockRegistry";

const INSTANCE_GATE_KEY = 0;

export const instanceGate: InstanceGate = {
  tryShared: ({ tx }) =>
    tryTransactionLock({ key: [lockClasses.instanceGate, INSTANCE_GATE_KEY], mode: advisoryLockModes.shared, tx })
};
