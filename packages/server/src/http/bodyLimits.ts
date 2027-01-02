import { KIB, MIB } from "@thresholdkit/utilities";

// An apply request bounds neither its files nor their ops, so this is a size for migrations written by people.
// One dry run holds every pending file, so a long history has to fit.
const APPLY_LIMIT_MIB = 4;
// Far above the largest body of the gateway, a role with its permissions, and small enough that many at once cost little.
const OTHER_LIMIT_KIB = 64;

export const bodyLimits = {
  apply: APPLY_LIMIT_MIB * MIB,
  other: OTHER_LIMIT_KIB * KIB
} as const;
