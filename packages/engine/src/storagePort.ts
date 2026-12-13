import type { UnionOf } from "@thresholdkit/shared-utilities/types";
import type { IsolationLevel, Transaction } from "kysely";

import type { EngineDB } from "./engineDb";

export const tenantIsolationLevels = {
  readCommitted: "read committed",
  repeatableRead: "repeatable read"
} as const satisfies Record<string, IsolationLevel>;

export type TenantIsolation = UnionOf<typeof tenantIsolationLevels>;

export const constraintModes = {
  deferred: "deferred",
  immediate: "immediate"
} as const;

export type ConstraintMode = UnionOf<typeof constraintModes>;

export type TenantTransaction<DB> = Pick<
  Transaction<DB>,
  "selectFrom" | "selectNoFrom" | "insertInto" | "updateTable" | "deleteFrom" | "fn"
> & {
  setConstraints: (mode: ConstraintMode) => Promise<void>;
  tryCatalogLock: () => Promise<boolean>;
};

export type EngineStorage<Ref> = {
  // Storage rolls back when work rejects, then rethrows that same error unchanged. The dispatcher
  // reads its expected-failure sentinel from that rethrow.
  tenantScoped: <T>(a: {
    tenant: Ref;
    isolation?: TenantIsolation;
    readOnly?: boolean;
    timeoutMs?: number;
    work: (tx: TenantTransaction<EngineDB>) => Promise<T>;
  }) => Promise<T>;
};

export type InstanceGate = {
  // Never waits: false means a restore holds the instance.
  tryShared: (a: { tx: Pick<TenantTransaction<EngineDB>, "selectNoFrom"> }) => Promise<boolean>;
};
