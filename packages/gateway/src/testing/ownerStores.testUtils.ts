import { type Nullable, nook, ok } from "@thresholdkit/utilities";
import { vi } from "vite-plus/test";

import type { Subject } from "../identity/subject";

import { type OwnerStore, ownershipErrorCodes } from "../ownership/defineOwnerStore";

// A module's store over owners kept in memory, one per scope id. `steps` records every call, in order.
export const createMemoryOwnerStore = ({
  kind,
  owners,
  steps
}: {
  kind: string;
  owners: Record<string, Subject>;
  steps: unknown[];
}) =>
  ({
    ownedBy: async ({ subjects }) =>
      Object.entries(owners).flatMap(([id, owner]) => (subjects.includes(owner) ? [id] : [])),
    ownerOf: vi.fn<OwnerStore["ownerOf"]>(async ({ scopeId }): Promise<Nullable<Subject>> => owners[scopeId] ?? null),
    transfer: vi.fn<OwnerStore["transfer"]>(async ({ from, scopeId, to }) => {
      steps.push(["transfer", kind, scopeId, from, to]);

      return owners[scopeId] === from ? ok() : nook({ code: ownershipErrorCodes.ownerChanged });
    }),
    transferAll: vi.fn<OwnerStore["transferAll"]>(async ({ previousOwners, to, within }) => {
      steps.push(["transferAll", kind, within, previousOwners, to]);

      return [];
    })
  }) satisfies OwnerStore;
