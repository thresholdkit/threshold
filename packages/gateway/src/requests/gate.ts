import type { Kysely } from "kysely";

import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { isDeepStrictEqual } from "node:util";

import type { Authorizer } from "../authorization/authorizer";
import type { ScopeAccess } from "../authorization/rules";
import type { ActionClass } from "../composition/actionClasses";
import type { Policy } from "../composition/defineAction";
import type { Composition } from "../composition/defineComposition";
import type { Notice } from "../composition/defineModule";
import type { Subject } from "../identity/subject";
import type { ResolvedTarget, Resolution } from "../structure/defineStructure";

import { type Caller, findCaller } from "../identity/callerReader";
import { once } from "../shared/once";
import { checkAdmission } from "./admission";
import { type GateErrorCode, gateErrors } from "./gateErrors";
import { toTargetScope } from "./targetScope";

export type GateRefusal =
  | FailureOutput<{ code: Exclude<GateErrorCode, typeof gateErrors.admissionDenied.code> }>
  | FailureOutput<{ code: typeof gateErrors.admissionDenied.code; notices: ReadonlyList<Notice>; reason: string }>;

export type GateOperation<TenantRef, Bound> = {
  actionClass: ActionClass;
  // What the work takes from the target, or null when it needs a tenant and the target has none.
  bind: (target: ResolvedTarget<TenantRef>) => Nullable<Bound>;
  policy: Policy;
};

export type GateCall<TenantRef, Bound> = {
  action: string;
  credential: Nullable<string>;
  now: Date;
  // Null for a name nothing declares.
  operation: Nullable<GateOperation<TenantRef, Bound>>;
  target: Nullable<string>;
};

export type GateOutput<TenantRef, Kind extends string, Bound> =
  | SuccessOutput<{
      // What the caller holds at the target. The owner stores are asked at most once between the policy and the work.
      access: () => Promise<ScopeAccess>;
      bound: Bound;
      caller: Caller;
      notices: ReadonlyList<Notice>;
      principal: Subject;
      // Asks again, from the credential on, whether the caller may still do this, on what was bound at first.
      recheck: () => Promise<boolean>;
      resolution: Resolution<TenantRef, Kind>;
    }>
  | GateRefusal;

export const defineGate = <TenantRef, Kind extends string>({
  authorizer,
  composition: { modules, structure },
  db
}: {
  authorizer: Authorizer;
  composition: Pick<Composition<TenantRef, Kind>, "modules" | "structure">;
  db: Kysely<unknown>;
}) => {
  const authorize = async <Bound>({ credential, operation, target }: GateCall<TenantRef, Bound>) => {
    const caller = await findCaller({ db, key: credential });

    if (caller === null) {
      return nook({ code: gateErrors.unauthenticated.code });
    }

    // Only a known caller learns which names exist.
    if (operation === null) {
      return nook({ code: gateErrors.unknownAction.code });
    }

    const parsed = toTargetScope({
      defaultScope: structure.defaultScope,
      scopeKinds: structure.scopeKinds,
      target
    });

    if (!parsed.ok) {
      return nook({ code: parsed.code });
    }

    const resolved = await structure.resolve({ db, scope: parsed.scope });

    if (!resolved.ok) {
      return nook({ code: resolved.code });
    }

    const { resolution } = resolved;

    const access = once(() => authorizer.accessAt({ caller, chain: resolution.chain }));

    if (!(await authorizer.allows({ access, caller, chain: resolution.chain, policy: operation.policy }))) {
      return nook({ code: gateErrors.forbidden.code });
    }

    return ok({ access, caller, operation, resolution });
  };

  // Steps run in this order and stop at the first refusal.
  return async <Bound>(call: GateCall<TenantRef, Bound>): Promise<GateOutput<TenantRef, Kind, Bound>> => {
    const authorized = await authorize(call);

    if (!authorized.ok) {
      return authorized;
    }

    const { access, caller, operation, resolution } = authorized;
    const bound = operation.bind(resolution.target);

    // Before admission: a request that can never run is not put to the checks, and its refusal carries no notices.
    if (bound === null) {
      return nook({ code: gateErrors.tenantRequired.code });
    }

    const admitted = await checkAdmission({
      action: call.action,
      actionClass: operation.actionClass,
      chain: resolution.chain,
      modules,
      now: call.now
    });

    if (!admitted.ok) {
      return nook({ code: gateErrors.admissionDenied.code, notices: admitted.notices, reason: admitted.reason });
    }

    return ok({
      access,
      bound,
      caller,
      notices: admitted.notices,
      principal: caller.subject,
      recheck: async () => {
        const again = await authorize(call);

        // A scope can move to another tenant while the work runs, which the policy alone would not notice.
        return again.ok && isDeepStrictEqual(operation.bind(again.resolution.target), bound);
      },
      resolution
    });
  };
};
