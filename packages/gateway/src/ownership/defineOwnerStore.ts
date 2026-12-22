import type { FailureOutput, Nullable, SuccessOutput } from "@thresholdkit/utilities";
import type { Kysely, Transaction } from "kysely";

import type { Subject } from "../identity/subject";

export const ownershipErrorCodes = { ownerChanged: "owner_changed" } as const;

// One store per scope kind, so a scope id is enough. The instance's id is "instance".
// Handles are untyped: a store adds its own tables with $extendTables, and Kysely refuses a typed handle here.
export type OwnerReader = {
  ownedBy: (a: { db: Kysely<unknown>; subject: Subject }) => Promise<readonly string[]>;
  ownerOf: (a: { db: Kysely<unknown>; scopeId: string }) => Promise<Nullable<Subject>>;
};

export type OwnerStore = OwnerReader & {
  transfer: (a: {
    from: Subject;
    scopeId: string;
    to: Subject;
    tx: Transaction<unknown>;
  }) => Promise<SuccessOutput | FailureOutput<{ code: typeof ownershipErrorCodes.ownerChanged }>>;
};

export const defineOwnerStore = (store: OwnerStore): OwnerStore => store;
