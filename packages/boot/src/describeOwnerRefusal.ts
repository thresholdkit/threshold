import type { UnionOf } from "@thresholdkit/utilities";

import { bootRefusals } from "./bootRefusals";
import { describeCause } from "./describeCause";

type OtherCode = Exclude<UnionOf<typeof bootRefusals>, typeof bootRefusals.keyNotWritten>;

const messages: Record<OtherCode, string> = {
  [bootRefusals.keyFileInTheWay]: `is in the way, and the instance has no owner yet: ${bootRefusals.keyFileInTheWay}. Move or delete it.`,
  [bootRefusals.loginNotOwner]: `the instance has no owner yet, and a login to which row level security applies cannot create it: ${bootRefusals.loginNotOwner}. Set it to the login that owns the tables.`,
  [bootRefusals.notBootstrapped]: `the instance has no owner yet, and a start does not create one: ${bootRefusals.notBootstrapped}.`,
  [bootRefusals.rootKeyOutputMissing]: `is required while the instance has no owner: ${bootRefusals.rootKeyOutputMissing}.`,
  [bootRefusals.seedKeyInactive]: `the key is revoked or has an expiry, so it cannot own the instance: ${bootRefusals.seedKeyInactive}.`,
  [bootRefusals.seedKeyRequired]: `is required while the instance has no owner: ${bootRefusals.seedKeyRequired}.`
};

// For a new owner key that could not be written to its file. The caller says what that left behind.
export const describeKeyNotWritten = (cause: unknown) =>
  `cannot be written: ${describeCause(cause)}: ${bootRefusals.keyNotWritten}.`;

// What a refusal of the first owner says. The caller names the setting and adds what only it knows. The two refusals of
// the key file continue its path.
export const describeOwnerRefusal = (
  refusal: { cause: unknown; code: typeof bootRefusals.keyNotWritten } | { code: OtherCode }
) =>
  refusal.code === bootRefusals.keyNotWritten
    ? `${describeKeyNotWritten(refusal.cause)} No owner was created.`
    : messages[refusal.code];
