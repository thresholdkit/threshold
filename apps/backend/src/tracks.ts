import type { ComponentDescriptor } from "@thresholdkit/postgres";

import { engineTrack } from "@thresholdkit/engine";
import { gatewayTrack, type ThresholdModule } from "@thresholdkit/gateway";

import { composition } from "./composition";

const builtInTracks = [engineTrack, gatewayTrack] satisfies readonly ComponentDescriptor[];

// Module migrations write to the gateway's tables, so module tracks run after the gateway. A failure stops the tracks after it.
export const tracksOf = (modules: readonly ThresholdModule[]): readonly ComponentDescriptor[] => [
  ...builtInTracks,
  ...modules.flatMap(({ track }) => (track === undefined ? [] : [track]))
];

export const tracks = tracksOf(composition.modules);
