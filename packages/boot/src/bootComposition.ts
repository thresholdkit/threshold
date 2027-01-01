import type { ComponentDescriptor, TrackScoping } from "@thresholdkit/postgres";
import type { Nullable } from "@thresholdkit/utilities";

// What the boot steps read of a composition.
export type BootComposition = {
  tenancy: { scoping: Nullable<TrackScoping> };
  tracks: readonly ComponentDescriptor[];
};
