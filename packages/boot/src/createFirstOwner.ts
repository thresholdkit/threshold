import type { MaintenanceDb } from "@thresholdkit/postgres";

import { bootstrapOutcomes, bootstrapOwner, type DeliverRootKey, readInstanceOwner } from "@thresholdkit/gateway";
import { errorCode } from "@thresholdkit/settings";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput, type UnionOf } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

import { bootRefusals } from "./bootRefusals";
import { INSUFFICIENT_PRIVILEGE } from "./describeCause";
import { type BootCommand, bootCommands, type OwnerPolicy, ownerPolicies } from "./ownerPolicies";
import { writeSecretFile } from "./secretFile";

const FILE_EXISTS = "EEXIST";

export type FirstOwnerRefusal =
  | FailureOutput<{ cause: unknown; code: typeof bootRefusals.keyNotWritten }>
  | FailureOutput<{ code: Exclude<UnionOf<typeof bootRefusals>, typeof bootRefusals.keyNotWritten> }>;

type CreateFirstOwnerResult =
  | SuccessOutput<{ outcome: typeof bootstrapOutcomes.minted | typeof bootstrapOutcomes.seeded }>
  // `seedKeyIgnored` says that the seed key is not the owner's, so it has no effect.
  | SuccessOutput<{ outcome: typeof bootstrapOutcomes.alreadyBootstrapped; seedKeyIgnored: boolean }>
  | FirstOwnerRefusal;

// The refusal of a policy that does not let the command create an owner here, or null when it may.
const toPolicyRefusal = ({
  command,
  ownerPolicy,
  seedKeyHash
}: {
  command: BootCommand;
  ownerPolicy: OwnerPolicy;
  seedKeyHash: Nullable<Buffer>;
}) =>
  match({ command, ownerPolicy, seedKeyHash })
    .returnType<Nullable<typeof bootRefusals.notBootstrapped | typeof bootRefusals.seedKeyRequired>>()
    .with({ ownerPolicy: ownerPolicies.onStart }, () => null)
    .with({ command: bootCommands.start, ownerPolicy: ownerPolicies.setupOnly }, () => bootRefusals.notBootstrapped)
    .with(
      { command: bootCommands.setup, ownerPolicy: ownerPolicies.setupOnly, seedKeyHash: null },
      () => bootRefusals.seedKeyRequired
    )
    .with({ command: bootCommands.setup, ownerPolicy: ownerPolicies.setupOnly, seedKeyHash: P.not(null) }, () => null)
    .exhaustive();

export const describeSeedKeyIgnored = (setting: string) =>
  `Warning: ${setting}: seed_key_ignored: the instance has an owner, and its key is not this one.`;

// Creates the first owner when the instance has none and the policy lets the command do it: the key of `seedKeyHash`, or
// else a new key that is written to `keyFile`. A refusal leaves no owner, no key and no file. A commit that fails after
// the key was written is no refusal: it throws, and leaves the file. Several processes may call it at once: one creates
// the owner. `db` logs in as the owner of the tables; with an owner any login will do.
export const createFirstOwner = async ({
  command,
  db,
  keyFile,
  ownerPolicy,
  seedKeyHash
}: {
  command: BootCommand;
  db: MaintenanceDb;
  keyFile: Nullable<string>;
  ownerPolicy: OwnerPolicy;
  seedKeyHash: Nullable<Buffer>;
}): Promise<CreateFirstOwnerResult> => {
  const owner = await readInstanceOwner({ db, seedKeyHash });

  if (owner.hasOwner) {
    return ok({ outcome: bootstrapOutcomes.alreadyBootstrapped, seedKeyIgnored: owner.seedKeyIgnored });
  }

  const refusal = toPolicyRefusal({ command, ownerPolicy, seedKeyHash });

  if (refusal !== null) {
    return nook({ code: refusal });
  }

  const writeFailures: unknown[] = [];
  // Only the delivery finds out that the file is there. A check before it would refuse a server that starts beside the
  // one that has written the file and not yet committed its owner.
  const deliver: Nullable<DeliverRootKey> =
    keyFile === null
      ? null
      : async (key) => {
          try {
            await writeSecretFile({ content: key, path: keyFile });
          } catch (error) {
            writeFailures.push(error);
            throw error;
          }
        };

  try {
    return await bootstrapOwner({ db, deliver, seedKeyHash });
  } catch (error) {
    if (writeFailures.includes(error)) {
      return errorCode(error) === FILE_EXISTS
        ? nook({ code: bootRefusals.keyFileInTheWay })
        : nook({ cause: error, code: bootRefusals.keyNotWritten });
    }

    // `bootstrapOwner` turns row security off, which Postgres refuses a login that the policies apply to.
    if (errorCode(error) === INSUFFICIENT_PRIVILEGE) {
      return nook({ code: bootRefusals.loginNotOwner });
    }

    throw error;
  }
};
