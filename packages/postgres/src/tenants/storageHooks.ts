import type { FailureOutput, SuccessOutput, UnionOf, ReadonlyList } from "@thresholdkit/utilities";
import type { Transaction } from "kysely";
import type { MigrationProvider } from "kysely/migration";

import type { MaintenanceDb } from "../connections/pools";
import type { LockKey } from "../locks/lockRegistry";
import type { ComponentDescriptor } from "../tracks/componentDescriptor";

export const reconcileModes = {
  apply: "apply",
  check: "check"
} as const;

export type ReconcileMode = UnionOf<typeof reconcileModes>;

export const bindLocks = {
  exclusiveTry: "exclusiveTry",
  shared: "shared"
} as const;

export type BindLock = UnionOf<typeof bindLocks>;

export type ReconcileResult = SuccessOutput | FailureOutput<{ code: string }>;

export type TenantBinding<TenantRef> = {
  bind: <Database>(input: {
    lock: BindLock;
    tenant: TenantRef;
    tx: Transaction<Database>;
  }) => Promise<Transaction<Database>>;
  catalogLock: (tenant: TenantRef) => LockKey;
};

export type TrackScoping = {
  // The policy track: runs first; its name starts with POLICY_TRACK_PREFIX.
  track: ComponentDescriptor;
  // Applied to scoped tracks only; instance tracks and the policy track keep their provider.
  // Migration names must stay unchanged: preflight and the ledger compare them.
  wrapMigrations: (provider: MigrationProvider) => MigrationProvider;
  reconcile?: (input: {
    db: MaintenanceDb;
    mode: ReconcileMode;
    schemas: ReadonlyList<string>;
  }) => Promise<ReconcileResult>;
};
