import type { Module } from "@thresholdkit/gateway";
import type { ComponentDescriptor, TrackScoping } from "@thresholdkit/postgres";
import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

// What the boot steps read of a composition.
export type BootComposition = {
  modules: ReadonlyList<Pick<Module, "bootCheck" | "name">>;
  tenancy: { scoping: Nullable<TrackScoping> };
  tracks: ReadonlyList<ComponentDescriptor>;
};
