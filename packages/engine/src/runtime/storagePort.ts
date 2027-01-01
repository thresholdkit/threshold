import type { FailureOutput, SuccessOutput, UnionOf } from "@thresholdkit/utilities";
import type { AccessMode, IsolationLevel, Transaction } from "kysely";

import type { EngineDB } from "../database/engineDb";

export const tenantIsolationLevels = {
  readCommitted: "read committed",
  repeatableRead: "repeatable read"
} as const satisfies Record<string, IsolationLevel>;

export type TenantIsolation = UnionOf<typeof tenantIsolationLevels>;

export const tenantAccessModes = {
  readOnly: "read only",
  readWrite: "read write"
} as const satisfies Record<string, AccessMode>;

export type TenantAccessMode = UnionOf<typeof tenantAccessModes>;

export const constraintModes = {
  deferred: "deferred",
  immediate: "immediate"
} as const;

export type ConstraintMode = UnionOf<typeof constraintModes>;

export type TenantTransaction<Database> = Pick<
  Transaction<Database>,
  "selectFrom" | "selectNoFrom" | "insertInto" | "updateTable" | "deleteFrom" | "fn"
> & {
  setConstraints: (mode: ConstraintMode) => Promise<void>;
  tryCatalogLock: () => Promise<boolean>;
};

export type EngineStorage<TenantRef> = {
  // Only a success that work returns is committed. A returned failure is rolled back and then returned, a rejection is
  // rolled back and rethrown unchanged, and a rollback that fails rejects.
  tenantScoped: <Output extends SuccessOutput | FailureOutput>(a: {
    tenant: TenantRef;
    isolation?: TenantIsolation;
    accessMode?: TenantAccessMode;
    timeoutMs?: number;
    work: (tx: TenantTransaction<EngineDB>) => Promise<Output>;
  }) => Promise<Output>;
};

export type InstanceGate = {
  // Never waits: false means a restore holds the instance.
  tryShared: (a: { tx: Pick<TenantTransaction<EngineDB>, "selectNoFrom"> }) => Promise<boolean>;
};
