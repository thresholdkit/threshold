import type { TrackScoping } from "./storageHooks";

// A top-level key that TrackScoping does not declare is `never`: a generic argument skips the excess property check.
export const defineTrackScoping = <const Scoping extends TrackScoping>(
  scoping: Scoping & Record<Exclude<keyof Scoping, keyof TrackScoping>, never>
): Scoping => scoping;
