import type { ReadonlyList } from "@thresholdkit/utilities";

import type { TrackReport, TrackState } from "./preflight";

export const POLICY_TRACK_PREFIX = "tenancy_";

export const isPolicyTrack = ({ name }: { name: string }) => name.startsWith(POLICY_TRACK_PREFIX);

export const namesInState = ({ reports, state }: { reports: ReadonlyList<TrackReport>; state: TrackState }) =>
  reports.flatMap((report) => (report.state === state ? [report.track] : []));
