import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  type UnionOf,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";

import type { MaintenanceDb } from "../connections/pools";

import { matchesNamedRows } from "../namedRows/checkNamedRows";
import { type ReconcileMode, type TrackScoping, reconcileModes } from "../tenants/storageHooks";
import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";
import { type PreflightResult, type TrackReport, type TrackState, preflight, trackStates } from "./preflight";
import { isPolicyTrack, namesInState } from "./trackNames";

export const storageRefusals = {
  migrationsPending: "migrations_pending",
  policyTrackNameInvalid: "policy_track_name_invalid",
  rowSecurityMismatch: "row_security_mismatch"
} as const;

export type StorageRefusal = UnionOf<typeof storageRefusals>;

export type TrackNameRefusal = FailureOutput<{
  code: typeof storageRefusals.policyTrackNameInvalid;
  tracks: ReadonlyList<string>;
}>;

export type PrepareStorageResult =
  | SuccessOutput<{ state: Exclude<TrackState, "diverged">; tracks: ReadonlyList<TrackReport> }>
  | FailureOutput<{ cause?: unknown; code: string; tracks: ReadonlyList<string> }>;

// No I/O: the names can be checked before any connection exists. The prefix is reserved with or without scoping.
export const checkTrackNames = ({
  components,
  scoping
}: {
  components: ReadonlyList<ComponentDescriptor>;
  scoping: Nullable<TrackScoping>;
}): SuccessOutput | TrackNameRefusal => {
  const misnamed = [
    ...(scoping === null || isPolicyTrack(scoping.track) ? [] : [scoping.track.name]),
    ...components.flatMap(({ name }) => (isPolicyTrack({ name }) ? [name] : []))
  ];

  return misnamed.length === 0 ? ok() : nook({ code: storageRefusals.policyTrackNameInvalid, tracks: misnamed });
};

const wrapScopedTracks = ({
  tracks,
  wrapMigrations
}: {
  tracks: ReadonlyList<ComponentDescriptor>;
  wrapMigrations: TrackScoping["wrapMigrations"];
}) =>
  tracks.map((descriptor) =>
    descriptor.tenancy === componentTenancies.scoped
      ? { ...descriptor, provider: wrapMigrations(descriptor.provider) }
      : descriptor
  );

// A track scoping brings its policy track and its wrapped migrations.
const tracksOf = ({
  components,
  scoping
}: {
  components: ReadonlyList<ComponentDescriptor>;
  scoping: Nullable<TrackScoping>;
}) =>
  scoping === null
    ? components
    : wrapScopedTracks({ tracks: [scoping.track, ...components], wrapMigrations: scoping.wrapMigrations });

// The state of the ledgers against the tracks as a server with this scoping runs them.
export const preflightStorage = async ({
  components,
  db,
  scoping
}: {
  components: ReadonlyList<ComponentDescriptor>;
  db: MaintenanceDb;
  scoping: Nullable<TrackScoping>;
}) =>
  preflight({
    components: tracksOf({ components, scoping }),
    db,
    policyTrack: scoping === null ? null : scoping.track.name
  });

// A newer server may migrate between this one's read of the ledgers and its turn at the migration lock. Kysely then
// finds a migration that this code does not have.
const whenDatabaseIsNowAhead = async (read: () => Promise<PreflightResult>) => {
  try {
    const report = await read();

    return report.ok && report.state === trackStates.databaseAhead ? report : null;
  } catch {
    // Whatever stops the second read, the migration's own failure is the one to report.
    return null;
  }
};

// The names of the tracks whose schema does not hold the row level security that they declare.
const tracksWithOtherRowSecurity = async ({
  db,
  tracks
}: {
  db: MaintenanceDb;
  tracks: ReadonlyList<ComponentDescriptor>;
}) => {
  const mismatched: string[] = [];

  // One after the other: when `db` is a transaction, two checks would change its settings at once.
  for (const { name, namedRows } of tracks) {
    if (namedRows !== undefined && !(await matchesNamedRows({ db, namedRows }))) {
      mismatched.push(name);
    }
  }

  return mismatched;
};

export const prepareStorage = async ({
  components,
  db,
  mode,
  scoping
}: {
  components: ReadonlyList<ComponentDescriptor>;
  db: MaintenanceDb;
  mode: ReconcileMode;
  scoping: Nullable<TrackScoping>;
}): Promise<PrepareStorageResult> => {
  const names = checkTrackNames({ components, scoping });

  if (!names.ok) {
    return names;
  }

  const tracks = tracksOf({ components, scoping });
  const readState = () => preflightStorage({ components, db, scoping });
  const report = await readState();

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
        tracks: namesInState({ reports, state: trackStates.codeAhead })
      });
    }

    const migrated = await migrateTracks({ db, tracks });

    if (!migrated.ok) {
      const ahead = await whenDatabaseIsNowAhead(readState);

      return ahead === null
        ? nook({ cause: migrated.cause, code: migrated.code, tracks: [migrated.track] })
        : ok({ state: trackStates.databaseAhead, tracks: ahead.tracks });
    }
  }

  const reconciled = await scoping?.reconcile?.({
    db,
    mode,
    schemas: tracks.flatMap(({ tenancy, schema }) => (tenancy === componentTenancies.scoped ? [schema] : []))
  });

  if (reconciled !== undefined && !reconciled.ok) {
    return nook({ code: reconciled.code, tracks: [] });
  }

  // Last, so that it sees what the reconcile left behind.
  const mismatched = await tracksWithOtherRowSecurity({ db, tracks });

  return mismatched.length > 0
    ? nook({ code: storageRefusals.rowSecurityMismatch, tracks: mismatched })
    : ok({ state, tracks: reports });
};
