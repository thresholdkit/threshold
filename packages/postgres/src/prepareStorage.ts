import { type FailureOutput, type SuccessOutput, type UnionOf, nook, ok } from "@thresholdkit/utilities";

import type { MaintenanceDb } from "./pools";

import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";
import { noTenancy } from "./noTenancy";
import { POLICY_TRACK_PREFIX, type TrackReport, type TrackState, preflight, trackStates } from "./preflight";
import { type TenancyPolicy, type ReconcileMode, reconcileModes } from "./tenancyPolicy";

export const storageRefusals = {
  migrationsPending: "migrations_pending",
  policyTrackNameInvalid: "policy_track_name_invalid",
  policyTrackRequired: "policy_track_required"
} as const;

export type StorageRefusal = UnionOf<typeof storageRefusals>;

export type CompositionRefusal = FailureOutput<{
  code: typeof storageRefusals.policyTrackNameInvalid | typeof storageRefusals.policyTrackRequired;
  tracks: readonly string[];
}>;

export type PrepareStorageResult =
  | SuccessOutput<{ state: Exclude<TrackState, "diverged">; tracks: readonly TrackReport[] }>
  | FailureOutput<{ cause?: unknown; code: string; tracks: readonly string[] }>;

const hasPolicyPrefix = ({ name }: { name: string }) => name.startsWith(POLICY_TRACK_PREFIX);

// No I/O: a policy and its components can be checked before any connection exists.
export const checkTenancyComposition = <TenantRef>({
  components,
  policy
}: {
  components: readonly ComponentDescriptor[];
  policy: TenancyPolicy<TenantRef>;
}): { ok: true } | CompositionRefusal => {
  const { track } = policy;

  if (track === undefined) {
    return policy === noTenancy ? ok() : nook({ code: storageRefusals.policyTrackRequired, tracks: [] });
  }

  const misnamed = [
    ...(hasPolicyPrefix(track) ? [] : [track.name]),
    ...components.flatMap(({ name }) => (hasPolicyPrefix({ name }) ? [name] : []))
  ];

  return misnamed.length === 0 ? ok() : nook({ code: storageRefusals.policyTrackNameInvalid, tracks: misnamed });
};

const wrapScopedTracks = <TenantRef>({
  policy,
  tracks
}: {
  policy: TenancyPolicy<TenantRef>;
  tracks: readonly ComponentDescriptor[];
}) =>
  tracks.map((descriptor) =>
    descriptor.tenancy === componentTenancies.scoped
      ? { ...descriptor, provider: policy.wrapMigrations(descriptor.provider) }
      : descriptor
  );

export const prepareStorage = async <TenantRef>({
  components,
  db,
  mode,
  policy
}: {
  components: readonly ComponentDescriptor[];
  db: MaintenanceDb;
  mode: ReconcileMode;
  policy: TenancyPolicy<TenantRef>;
}): Promise<PrepareStorageResult> => {
  const composition = checkTenancyComposition({ components, policy });

  if (!composition.ok) {
    return composition;
  }

  const { track } = policy;
  const tracks = wrapScopedTracks({ policy, tracks: track === undefined ? components : [track, ...components] });
  const report = await preflight({ components: tracks, db, policyTrack: track?.name ?? null });

  if (!report.ok) {
    return report;
  }

  const { state, tracks: reports } = report;

  if (state === trackStates.databaseAhead) {
    return ok({ state, tracks: reports });
  }

  if (state === trackStates.codeAhead) {
    if (mode === reconcileModes.check) {
      return nook({
        code: storageRefusals.migrationsPending,
        tracks: reports.flatMap((entry) => (entry.state === trackStates.codeAhead ? [entry.track] : []))
      });
    }

    const migrated = await migrateTracks({ db, tracks });

    if (!migrated.ok) {
      return nook({ cause: migrated.cause, code: migrated.code, tracks: [migrated.track] });
    }
  }

  const reconciled = await policy.reconcile?.({
    db,
    mode,
    schemas: tracks.flatMap(({ tenancy, schema }) => (tenancy === componentTenancies.scoped ? [schema] : []))
  });

  if (reconciled !== undefined && !reconciled.ok) {
    return nook({ code: reconciled.code, tracks: [] });
  }

  return ok({ state, tracks: reports });
};
