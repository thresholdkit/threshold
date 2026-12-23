import type { UnionOf } from "@thresholdkit/utilities";

import { structureErrorCodes } from "../structure/defineStructure";

export const gateErrorCodes = {
  admissionDenied: "admission_denied",
  forbidden: "forbidden",
  scopeUnavailable: structureErrorCodes.scopeUnavailable,
  targetInvalid: "target_invalid",
  targetMissing: "target_missing",
  tenantRequired: "tenant_required",
  unauthenticated: "unauthenticated",
  unknownAction: "unknown_action"
} as const;
export type GateErrorCode = UnionOf<typeof gateErrorCodes>;
