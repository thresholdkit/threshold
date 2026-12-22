import type { ThresholdModule } from "./defineThresholdModule";

declare const definedModule: unique symbol;

// Type-only brand: only defineThresholdModule returns it, so a plain object is refused where modules are expected.
export type DefinedModule<
  Name extends string = string,
  Kind extends string = string,
  OwnedKind extends string = string,
  Permission extends string = string,
  Action extends string = string
> = ThresholdModule<Name, Kind, OwnedKind, Permission, Action> & { readonly [definedModule]: true };

// The brand exists only in types, so this cast adds nothing at runtime.
export const brandModule = <Module>(module: Module): Module & { readonly [definedModule]: true } =>
  module as Module & { readonly [definedModule]: true };
