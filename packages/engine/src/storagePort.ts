import type { UnionOf } from "@thresholdkit/shared-utilities/types";
import type { AccessMode, IsolationLevel, Transaction } from "kysely";

import type { EngineDB } from "./engineDb";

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
  // Storage rolls back when work rejects, then rethrows that same error unchanged. The dispatcher
  // reads its expected-failure sentinel from that rethrow.
  tenantScoped: <Result>(a: {
    tenant: TenantRef;
    isolation?: TenantIsolation;
    accessMode?: TenantAccessMode;
    timeoutMs?: number;
    work: (tx: TenantTransaction<EngineDB>) => Promise<Result>;
  }) => Promise<Result>;
};

export type InstanceGate = {
  // Never waits: false means a restore holds the instance.
  tryShared: (a: { tx: Pick<TenantTransaction<EngineDB>, "selectNoFrom"> }) => Promise<boolean>;
};
