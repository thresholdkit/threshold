import type { Kysely } from "kysely";

import { type FailureOutput, type Nullable, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import type { Authorizer } from "../authorization/authorizer";
import type { ActionClass, Policy } from "../composition/defineAction";
import type { Composition } from "../composition/defineThresholdComposition";
import type { Notice } from "../composition/defineThresholdModule";
import type { Subject } from "../identity/subject";
import type { Resolution } from "../structure/defineStructure";

import { type Caller, findCaller } from "../identity/callerReader";
import { checkAdmission } from "./admission";
import { type GateErrorCode, gateErrorCodes } from "./gateErrorCodes";
import { toTargetScope } from "./targetScope";

type GateRefusal =
  | FailureOutput<{ code: Exclude<GateErrorCode, typeof gateErrorCodes.admissionDenied> }>
  | FailureOutput<{ code: typeof gateErrorCodes.admissionDenied; notices: readonly Notice[]; reason: string }>;

export type GateCall = {
  action: string;
  actionClass: ActionClass;
  credential: Nullable<string>;
  now: Date;
  policy: Policy;
  target: Nullable<string>;
};

export type GateOutput<TenantRef, Kind extends string> =
  | SuccessOutput<{
      caller: Caller;
      notices: readonly Notice[];
      principal: Subject;
      resolution: Resolution<TenantRef, Kind>;
    }>
  | GateRefusal;

// Steps run in this order and stop at the first refusal.
export const createGate =
  <TenantRef, Kind extends string>({
    authorizer,
    composition: { modules, structure },
    db
  }: {
    authorizer: Authorizer;
    composition: Pick<Composition<TenantRef, Kind>, "modules" | "structure">;
    db: Kysely<unknown>;
  }) =>
  async ({ action, actionClass, credential, now, policy, target }: GateCall): Promise<GateOutput<TenantRef, Kind>> => {
    const caller = await findCaller({ db, key: credential });

    if (caller === null) {
      return nook({ code: gateErrorCodes.unauthenticated });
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

    if (!(await authorizer.allows({ caller, chain: resolution.chain, policy }))) {
      return nook({ code: gateErrorCodes.forbidden });
    }

    const admitted = await checkAdmission({ action, actionClass, chain: resolution.chain, modules, now });

    return admitted.ok
      ? ok({ caller, notices: admitted.notices, principal: caller.subject, resolution })
      : nook({ code: gateErrorCodes.admissionDenied, notices: admitted.notices, reason: admitted.reason });
  };
