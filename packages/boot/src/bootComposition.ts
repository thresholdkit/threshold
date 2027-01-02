import type { Module } from "@thresholdkit/gateway";
import type { ComponentDescriptor, TrackScoping } from "@thresholdkit/postgres";
import type { Nullable } from "@thresholdkit/utilities";

// What the boot steps read of a composition.
export type BootComposition = {
  modules: ReadonlyArray<Pick<Module, "bootCheck" | "name">>;
  tenancy: { scoping: Nullable<TrackScoping> };
  tracks: ReadonlyArray<ComponentDescriptor>;
};
