import { z } from "zod";

import type { Settings } from "../client/readSettings";

import { invalidResponse, requestIdOf } from "../api/send";
import { catalogLedger } from "../gen/rootApi";

// Not the strict schema of the protocol: a later server adds fields.
const ledgerSchema = z.array(z.object({ catalogVersion: z.int(), checksum: z.string(), name: z.string() }));

export type Ledger = z.infer<typeof ledgerSchema>;

// Reads the applied migrations from the server, the oldest first, or throws a `ThresholdError`.
export const requestLedger = async (settings: Settings): Promise<Ledger> => {
  const { data, headers, status } = await catalogLedger({ settings });
  const ledger = ledgerSchema.safeParse(data);

  if (!ledger.success) {
    throw invalidResponse({ requestId: requestIdOf({ headers, key: settings.key }), status });
  }

  return ledger.data;
};
