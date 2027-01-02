import type { ComponentDescriptor } from "@thresholdkit/postgres";

import { engineTrack } from "@thresholdkit/engine";

import type { Module } from "./defineModule";

import { gatewayTrack } from "../database/gatewayTrack";

const builtInTracks = [engineTrack, gatewayTrack] satisfies ReadonlyArray<ComponentDescriptor>;

// Module migrations write to the gateway's tables, so module tracks run after the gateway's. A failure stops the tracks
// after it.
export const tracksOf = (modules: ReadonlyArray<Pick<Module, "track">>): ReadonlyArray<ComponentDescriptor> => [
  ...builtInTracks,
  ...modules.flatMap(({ track }) => track ?? [])
];
