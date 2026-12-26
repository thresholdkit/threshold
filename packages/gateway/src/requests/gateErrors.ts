import { failureStatuses, systemStatuses } from "@thresholdkit/routes";

import { ruleErrors } from "../authorization/rules";
import { type CodeOf, defineSystemErrors } from "../errors/defineErrors";
import { structureErrors } from "../structure/defineStructure";

// What any request can be refused with before its action runs.
export const gateErrors = defineSystemErrors({
  admissionDenied: {
    code: "admission_denied",
    status: failureStatuses.forbidden,
    summary: "A rule of this server refused the request. The reason says which one."
  },
  forbidden: ruleErrors.forbidden,
  scopeUnavailable: structureErrors.scopeUnavailable,
  targetInvalid: {
    code: "target_invalid",
    status: failureStatuses.badRequest,
    summary: "The target of the request is not valid."
  },
  targetMissing: {
    code: "target_missing",
    status: failureStatuses.badRequest,
    summary: "The request names no target."
  },
  tenantRequired: {
    code: "tenant_required",
    status: failureStatuses.badRequest,
    summary: "The request needs a target that belongs to a tenant."
  },
  unauthenticated: {
    code: "unauthenticated",
    status: systemStatuses.unauthorized,
    summary: "The request has no valid API key."
  },
  // Every served route names an action of the instance, so over HTTP this is a fault of the server.
  unknownAction: { code: "unknown_action", status: systemStatuses.internalError, summary: "There is no such action." }
});

export type GateErrorCode = CodeOf<typeof gateErrors>;
