import type { Nullable } from "@thresholdkit/utilities";

import { bootRefusals } from "./bootRefusals";
import { type OwnerPolicy, ownerPolicies } from "./ownerPolicies";
import { isTaken } from "./secretFile";

const mayMintByPolicy: Record<OwnerPolicy, boolean> = {
  [ownerPolicies.onStart]: true,
  [ownerPolicies.setupOnly]: false
};

// Why a setup could create no key for a first owner, asked before it changes anything: there is no seed key, the
// policy allows no new key or its file is taken, and the instance has no owner. `hasOwner` is asked only then.
export const checkOwnerKey = async ({
  hasOwner,
  keyFile,
  ownerPolicy,
  seedKeyHash
}: {
  hasOwner: () => Promise<boolean>;
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  seedKeyHash: Nullable<Buffer>;
}): Promise<Nullable<typeof bootRefusals.keyFileInTheWay | typeof bootRefusals.seedKeyRequired>> => {
  const mayMint = mayMintByPolicy[ownerPolicy];

  if (seedKeyHash !== null || (mayMint && !(await isTaken(keyFile))) || (await hasOwner())) {
    return null;
  }

  return mayMint ? bootRefusals.keyFileInTheWay : bootRefusals.seedKeyRequired;
};
