import {
  bootCommands,
  bootRefusals,
  type BootComposition,
  checkOwnerKey,
  createFirstOwner,
  describeBootWarning,
  describeSeedKeyIgnored,
  type FirstOwnerRefusal,
  hasOwner,
  type OwnerPolicy,
  prepareDatabase,
  probe,
  runBootChecks
} from "@thresholdkit/boot";
import { bootstrapOutcomes } from "@thresholdkit/gateway";
import { type MaintenanceDb, reconcileModes } from "@thresholdkit/postgres";
import { settingNames } from "@thresholdkit/settings";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

import { loginExists } from "./roleCatalog";
import { setupRefusals, type SetupProblem } from "./setupProblems";

// What a setup reads of a composition.
export type SetupComposition = BootComposition;

export type SetupResult = SuccessOutput | FailureOutput<{ problem: SetupProblem }>;

const toProblem = ({ keyFile, refusal }: { keyFile: string; refusal: FirstOwnerRefusal }) =>
  match(refusal)
    .returnType<SetupProblem>()
    .with({ code: setupRefusals.keyFileInTheWay }, () => ({ code: setupRefusals.keyFileInTheWay, keyFile }))
    .with({ code: setupRefusals.keyNotWritten }, ({ cause, code }) => ({ cause, code, keyFile }))
    .with(
      { code: setupRefusals.loginNotOwner },
      { code: setupRefusals.seedKeyInactive },
      { code: setupRefusals.seedKeyRequired },
      // These say all that the setup says of them.
      (problem) => problem
    )
    // A setup always has a file for a new key, and creates the owner that a start would not.
    .with({ code: bootRefusals.notBootstrapped }, { code: bootRefusals.rootKeyOutputMissing }, ({ code }) => {
      throw new Error(`A setup was refused as a start is: ${code}.`);
    })
    .exhaustive();

// Migrates, gives the server's login its rights and creates the first owner: the key of `seedKeyHash`, or else a new one
// that goes to `keyFile`, where `ownerPolicy` allows that. Safe to run again. What can be refused is checked before
// anything changes. `db` logs in as the owner of the tables, and `serverLogin` is undefined when the server uses that
// login too.
export const setupInstance = async ({
  composition,
  db,
  keyFile,
  ownerPolicy,
  report,
  seedKeyHash,
  seedKeyName = settingNames.seedKeyHash,
  serverLogin
}: {
  composition: SetupComposition;
  db: MaintenanceDb;
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  report: (line: string) => void;
  seedKeyHash: Nullable<Buffer>;
  // What the lines about the seed key call it: its setting, and where that came from.
  seedKeyName?: string;
  serverLogin: string | undefined;
}): Promise<SetupResult> => {
  const reached = await probe(db);

  if (!reached.ok) {
    return nook({ problem: { cause: reached.cause, code: setupRefusals.databaseUnreachable } });
  }

  if (serverLogin !== undefined && !(await loginExists({ db, login: serverLogin }))) {
    return nook({ problem: { code: setupRefusals.serverLoginMissing, login: serverLogin } });
  }

  const refusal = await checkOwnerKey({ hasOwner: () => hasOwner(db), keyFile, ownerPolicy, seedKeyHash });

  if (refusal !== null) {
    return nook({
      problem: refusal === setupRefusals.keyFileInTheWay ? { code: refusal, keyFile } : { code: refusal }
    });
  }

  const prepared = await prepareDatabase({ composition, db, mode: reconcileModes.apply, report, serverLogin });

  if (!prepared.ok) {
    return nook({
      problem: {
        cause: prepared.cause,
        code: setupRefusals.storageRefused,
        refusal: prepared.code,
        tracks: prepared.tracks
      }
    });
  }

  const checked = await runBootChecks({ modules: composition.modules, now: new Date() });

  for (const warning of checked.warnings) {
    report(describeBootWarning(warning));
  }

  if (!checked.ok) {
    return nook({ problem: { code: setupRefusals.bootRefused, module: checked.module, refusal: checked.code } });
  }

  if (serverLogin === undefined) {
    report("Warning: the server logs in as the owner of the tables, so row level security does not protect it.");
  }

  const owner = await createFirstOwner({
    command: bootCommands.setup,
    db,
    keyFile,
    ownerPolicy,
    seedKeyHash
  });

  if (!owner.ok) {
    return nook({ problem: toProblem({ keyFile, refusal: owner }) });
  }

  match(owner)
    .with({ outcome: bootstrapOutcomes.minted }, () => report(`Created the first owner. Its key is in ${keyFile}`))
    .with({ outcome: bootstrapOutcomes.seeded }, () =>
      report(`Created the first owner, with the seed key of ${seedKeyName}.`)
    )
    .with({ outcome: bootstrapOutcomes.alreadyBootstrapped, seedKeyIgnored: P.select() }, (seedKeyIgnored) => {
      report("The instance has an owner, so no key was made.");

      if (seedKeyIgnored) {
        report(describeSeedKeyIgnored(seedKeyName));
      }
    })
    .exhaustive();

  return ok();
};
