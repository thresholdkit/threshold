import { type FailureOutput, type Nullable, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import { INSTANCE_KIND, type ScopeRef } from "../structure/defineStructure";
import { gateErrorCodes } from "./gateErrorCodes";

// Exactly one colon and no white space, so that a value has one reading only.
const NAMED_SCOPE = /^(?<kind>[^\s:]+):(?<id>[^\s:]+)$/;

type TargetScopeOutput<Kind extends string> =
  | SuccessOutput<{ scope: ScopeRef<Kind> }>
  | FailureOutput<{
      code:
        | typeof gateErrorCodes.scopeUnavailable
        | typeof gateErrorCodes.targetInvalid
        | typeof gateErrorCodes.targetMissing;
    }>;

// `target` is `instance` or `<kind>:<id>`. The default stands in only for an absent value, never for a bad one.
export const toTargetScope = <Kind extends string>({
  defaultScope,
  scopeKinds,
  target
}: {
  defaultScope?: ScopeRef<NoInfer<Kind>>;
  scopeKinds: readonly Kind[];
  target: Nullable<string>;
}): TargetScopeOutput<Kind> => {
  if (target === null) {
    return defaultScope === undefined ? nook({ code: gateErrorCodes.targetMissing }) : ok({ scope: defaultScope });
  }

  // The compiler cannot narrow ScopeRef for a generic Kind: the instance has no id, and every other kind has one.
  if (target === INSTANCE_KIND) {
    return ok({ scope: { kind: INSTANCE_KIND } as ScopeRef<Kind> });
  }

  const [, kind, id] = NAMED_SCOPE.exec(target) ?? [];

  if (kind === undefined || id === undefined || kind === INSTANCE_KIND) {
    return nook({ code: gateErrorCodes.targetInvalid });
  }

  const knownKind = scopeKinds.find((candidate) => candidate === kind);

  return knownKind === undefined
    ? nook({ code: gateErrorCodes.scopeUnavailable })
    : ok({ scope: { id, kind: knownKind } as ScopeRef<Kind> });
};
