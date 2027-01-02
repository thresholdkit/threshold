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

import { type ComponentDescriptor, type ComponentTenancy, componentTenancies } from "./componentDescriptor";
import { readLedgers, type TrackLedgers } from "./ledgers";
import { isPolicyTrack, namesInState } from "./trackNames";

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

export type KnownTrack = { migrations: ReadonlyList<string>; name: string; tenancy: ComponentTenancy };

export type PreflightResult =
  | SuccessOutput<{ state: Exclude<TrackState, "diverged">; tracks: ReadonlyList<TrackReport> }>
  | FailureOutput<{ code: PreflightRefusal; tracks: ReadonlyList<string> }>;

const isPrefix = ({ longer, prefix }: { longer: ReadonlyList<string>; prefix: ReadonlyList<string> }) =>
  prefix.length <= longer.length && prefix.every((name, index) => name === longer[index]);

// Default sort compares UTF-16 code units, as the Migrator sorts provider keys.
const sortNames = (names: readonly string[]) => names.toSorted();

const classifyTrack = ({ code, ledger }: { code: ReadonlyList<string>; ledger: ReadonlyList<string> }): TrackState => {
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
  known: ReadonlyList<KnownTrack>;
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

const reportsOf = ({ known, ledgers }: { known: ReadonlyList<KnownTrack>; ledgers: TrackLedgers }) => {
  const knownNames = new Set(known.map(({ name }) => name));
  const knownReports = known.map(({ migrations, name }): TrackReport => {
    const ledger = ledgers.get(name) ?? [];

    return {
      known: true,
      state: classifyTrack({ code: sortNames(migrations), ledger: sortNames(ledger) }),
      track: name
    };
  });
  const unknownReports = sortNames([...ledgers.keys()]).flatMap((track) =>
    !knownNames.has(track) ? [{ known: false, state: trackStates.databaseAhead, track }] : []
  );

  return [...knownReports, ...unknownReports];
};

export const classifyLedgers = ({
  known,
  ledgers,
  policyTrack
}: {
  known: ReadonlyList<KnownTrack>;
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
  components: ReadonlyList<ComponentDescriptor>;
  db: MaintenanceDb;
  policyTrack: Nullable<string>;
}): Promise<PreflightResult> => {
  const known = await Promise.all(components.map(readKnownTrack));
  const ledgers = await readLedgers({ db });

  return classifyLedgers({ known, ledgers, policyTrack });
};
