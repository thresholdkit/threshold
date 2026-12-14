import type { FailureOutput, Nullable, SuccessOutput, UnionOf } from "@thresholdkit/shared-utilities/types";

import { nook, ok } from "@thresholdkit/shared-utilities/output";

import type { MaintenanceDb } from "./pools";

import { type ComponentDescriptor, type ComponentTenancy, componentTenancies } from "./componentDescriptor";
import { readLedgers, type TrackLedgers } from "./ledgers";

export const POLICY_TRACK_PREFIX = "tenancy_";

export const trackStates = {
  codeAhead: "codeAhead",
  current: "current",
  databaseAhead: "databaseAhead",
  diverged: "diverged"
} as const;

export type TrackState = UnionOf<typeof trackStates>;

export const preflightRefusals = {
  ledgerDiverged: "ledger_diverged",
  ledgerMixed: "ledger_mixed",
  storagePolicyMismatch: "storage_policy_mismatch"
} as const;

export type PreflightRefusal = UnionOf<typeof preflightRefusals>;

export type TrackReport = { known: boolean; state: TrackState; track: string };

export type KnownTrack = { migrations: readonly string[]; name: string; tenancy: ComponentTenancy };

export type PreflightResult =
  | SuccessOutput<{ state: Exclude<TrackState, "diverged">; tracks: readonly TrackReport[] }>
  | FailureOutput<{ code: PreflightRefusal; tracks: readonly string[] }>;

const isPolicyTrack = ({ name }: { name: string }) => name.startsWith(POLICY_TRACK_PREFIX);

const isPrefix = ({ longer, prefix }: { longer: readonly string[]; prefix: readonly string[] }) =>
  prefix.length <= longer.length && prefix.every((name, index) => name === longer[index]);

// Default sort compares UTF-16 code units, as the Migrator sorts provider keys.
const sortNames = (names: readonly string[]) => names.toSorted();

const classifyTrack = ({ code, ledger }: { code: readonly string[]; ledger: readonly string[] }): TrackState => {
  if (isPrefix({ longer: code, prefix: ledger })) {
    return ledger.length === code.length ? trackStates.current : trackStates.codeAhead;
  }

  if (isPrefix({ longer: ledger, prefix: code })) {
    return trackStates.databaseAhead;
  }

  return trackStates.diverged;
};

const findPolicyMismatch = ({
  known,
  ledgers,
  policyTrack
}: {
  known: readonly KnownTrack[];
  ledgers: TrackLedgers;
  policyTrack: Nullable<string>;
}): readonly string[] => {
  const policyLedgers = [...ledgers.keys()].filter((name) => isPolicyTrack({ name }));

  if (policyTrack === null) {
    return policyLedgers;
  }

  const foreign = policyLedgers.filter((name) => name !== policyTrack);

  if (foreign.length > 0) {
    return foreign;
  }

  if (ledgers.has(policyTrack)) {
    return [];
  }

  return known.flatMap(({ name, tenancy }) =>
    tenancy === componentTenancies.scoped && ledgers.has(name) ? [name] : []
  );
};

const reportsOf = ({ known, ledgers }: { known: readonly KnownTrack[]; ledgers: TrackLedgers }) => {
  const knownNames = new Set(known.map(({ name }) => name));
  const knownReports = known.map(({ migrations, name }): TrackReport => {
    const ledger = ledgers.get(name);

    return {
      known: true,
      state:
        ledger === undefined
          ? classifyTrack({ code: sortNames(migrations), ledger: [] })
          : classifyTrack({ code: sortNames(migrations), ledger: sortNames(ledger) }),
      track: name
    };
  });
  const unknownReports = sortNames([...ledgers.keys()]).flatMap((track) =>
    !knownNames.has(track) ? [{ known: false, state: trackStates.databaseAhead, track }] : []
  );

  return [...knownReports, ...unknownReports];
};

const namesInState = ({ reports, state }: { reports: readonly TrackReport[]; state: TrackState }) =>
  reports.flatMap((report) => (report.state === state ? [report.track] : []));

export const classifyLedgers = ({
  known,
  ledgers,
  policyTrack
}: {
  known: readonly KnownTrack[];
  ledgers: TrackLedgers;
  policyTrack: Nullable<string>;
}): PreflightResult => {
  const mismatched = findPolicyMismatch({ known, ledgers, policyTrack });

  if (mismatched.length > 0) {
    return nook({ code: preflightRefusals.storagePolicyMismatch, tracks: mismatched });
  }

  const tracks = reportsOf({ known, ledgers });
  const diverged = namesInState({ reports: tracks, state: trackStates.diverged });

  if (diverged.length > 0) {
    return nook({ code: preflightRefusals.ledgerDiverged, tracks: diverged });
  }

  const codeAhead = namesInState({ reports: tracks, state: trackStates.codeAhead });
  const databaseAhead = namesInState({ reports: tracks, state: trackStates.databaseAhead });

  if (codeAhead.length > 0 && databaseAhead.length > 0) {
    return nook({
      code: preflightRefusals.ledgerMixed,
      tracks: tracks.flatMap(({ state, track }) =>
        state === trackStates.codeAhead || state === trackStates.databaseAhead ? [track] : []
      )
    });
  }

  if (databaseAhead.length > 0) {
    return ok({ state: trackStates.databaseAhead, tracks });
  }

  if (codeAhead.length > 0) {
    return ok({ state: trackStates.codeAhead, tracks });
  }

  return ok({ state: trackStates.current, tracks });
};

const readKnownTrack = async ({ name, provider, tenancy }: ComponentDescriptor): Promise<KnownTrack> => ({
  migrations: Object.keys(await provider.getMigrations()),
  name,
  tenancy
});

export const preflight = async ({
  components,
  db,
  policyTrack
}: {
  components: readonly ComponentDescriptor[];
  db: MaintenanceDb;
  policyTrack: Nullable<string>;
}): Promise<PreflightResult> => {
  const known = await Promise.all(components.map(readKnownTrack));
  const ledgers = await readLedgers({ db });

  return classifyLedgers({ known, ledgers, policyTrack });
};
