import type { FailureOutput, SuccessOutput, ReadonlyList } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { failureStatuses } from "@thresholdkit/routes";

import { type CodeOf, defineErrors } from "../errors/defineErrors";

export const INSTANCE_KIND = "instance";
export type InstanceKind = typeof INSTANCE_KIND;

type ScopeRefOf<Kind extends string> = Kind extends InstanceKind ? { kind: InstanceKind } : { kind: Kind; id: string };

// Only the instance has no id. Plain `string` stands for "any structure's kinds".
export type ScopeRef<Kind extends string = string> = string extends Kind
  ? { kind: InstanceKind } | { kind: string; id: string }
  : ScopeRefOf<Kind>;

export const targetKinds = { instance: "instance", tenant: "tenant" } as const;

// The target first, then each containing scope, the instance last.
export type ScopeChain<Kind extends string = string> = readonly [ScopeRef<Kind>, ...ScopeRef<Kind>[]];

export type ResolvedTarget<TenantRef> =
  | { kind: typeof targetKinds.tenant; tenant: TenantRef }
  | { kind: typeof targetKinds.instance };

export type Resolution<TenantRef, Kind extends string> = {
  chain: ScopeChain<Kind>;
  target: ResolvedTarget<TenantRef>;
};

export const structureErrors = defineErrors({
  scopeUnavailable: {
    code: "scope_unavailable",
    status: failureStatuses.notFound,
    summary: "The scope of the request is not available."
  }
});

export type ResolveOutput<TenantRef, Kind extends string> =
  | SuccessOutput<{ resolution: Resolution<TenantRef, Kind> }>
  | FailureOutput<{ code: CodeOf<typeof structureErrors> }>;

export type Structure<TenantRef, Kind extends string> = {
  scopeKinds: ReadonlyList<Kind>;
  membershipKind: NoInfer<Kind>;
  defaultScope?: ScopeRef<NoInfer<Kind>>;
  // Checks the id, which may be any text a request sent, and puts the id as stored into the chain.
  resolve: (a: {
    db: Kysely<unknown>;
    scope: ScopeRef<NoInfer<Kind>>;
  }) => Promise<ResolveOutput<TenantRef, NoInfer<Kind>>>;
};

export const defineStructure = <TenantRef, const Kind extends string>(
  structure: Structure<TenantRef, Kind> &
    (InstanceKind extends Kind ? unknown : { error: "scopeKinds must include the instance" })
): Structure<TenantRef, Kind> => structure;

// The scope a new owner must already belong to; a target above it falls back to the instance.
export const membershipScopeOf = ({ chain, membershipKind }: { chain: ScopeChain; membershipKind: string }): ScopeRef =>
  chain.find(({ kind }) => kind === membershipKind) ?? chain.at(-1) ?? chain[0];
