import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";

import { INSTANCE_KIND, type ScopeRef } from "../structure/defineStructure";
import { gateErrors } from "./gateErrors";

// A kind or an id in a target. No colon and no white space, so that a value has one reading only.
const TARGET_PART = String.raw`[^\s:]+`;
const NAMED_SCOPE = new RegExp(`^(?<kind>${TARGET_PART}):(?<id>${TARGET_PART})$`);
const NAMEABLE_KIND = new RegExp(`^${TARGET_PART}$`);

export const isNameableKind = (kind: string) => NAMEABLE_KIND.test(kind);

type TargetScopeOutput<Kind extends string> =
  | SuccessOutput<{ scope: ScopeRef<Kind> }>
  | FailureOutput<{
      code:
        | typeof gateErrors.scopeUnavailable.code
        | typeof gateErrors.targetInvalid.code
        | typeof gateErrors.targetMissing.code;
    }>;

// `target` is `instance` or `<kind>:<id>`. The default stands in only for an absent value, never for a bad one.
export const toTargetScope = <Kind extends string>({
  defaultScope,
  scopeKinds,
  target
}: {
  defaultScope?: ScopeRef<NoInfer<Kind>>;
  scopeKinds: ReadonlyList<Kind>;
  target: Nullable<string>;
}): TargetScopeOutput<Kind> => {
  if (target === null) {
    return defaultScope === undefined ? nook({ code: gateErrors.targetMissing.code }) : ok({ scope: defaultScope });
  }

  // The compiler cannot narrow ScopeRef for a generic Kind: the instance has no id, and every other kind has one.
  if (target === INSTANCE_KIND) {
    return ok({ scope: { kind: INSTANCE_KIND } as ScopeRef<Kind> });
  }

  const [, kind, id] = NAMED_SCOPE.exec(target) ?? [];

  if (kind === undefined || id === undefined || kind === INSTANCE_KIND) {
    return nook({ code: gateErrors.targetInvalid.code });
  }

  const knownKind = scopeKinds.find((candidate) => candidate === kind);

  return knownKind === undefined
    ? nook({ code: gateErrors.scopeUnavailable.code })
    : ok({ scope: { id, kind: knownKind } as ScopeRef<Kind> });
};
