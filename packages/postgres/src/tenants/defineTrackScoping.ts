import type { ComponentTenancy, DeclaredComponent } from "../tracks/componentDescriptor";
import type { TrackScoping } from "./storageHooks";

type DeclaredScoping<Name extends string, Schema extends string, Tenancy extends ComponentTenancy> = Readonly<{
  track: DeclaredComponent<Name, Schema, Tenancy>;
}> &
  TrackScoping;

// Only the literals of the track are generic, for the reason that `defineComponentDescriptor` gives.
export const defineTrackScoping = <
  const Name extends string,
  const Schema extends string,
  const Tenancy extends ComponentTenancy
>(
  scoping: DeclaredScoping<Name, Schema, Tenancy>
): DeclaredScoping<Name, Schema, Tenancy> => scoping;
