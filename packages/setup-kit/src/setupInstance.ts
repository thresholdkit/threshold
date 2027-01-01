import {
  type BootComposition,
  createFirstOwner,
  describeBootWarning,
  hasOwner,
  isTaken,
  prepareDatabase,
  probe,
  runBootChecks
} from "@thresholdkit/boot";
import { bootstrapOutcomes } from "@thresholdkit/gateway";
import { type MaintenanceDb, reconcileModes } from "@thresholdkit/postgres";
import { type FailureOutput, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";

import { loginExists } from "./roleCatalog";
import { setupRefusals, type SetupProblem } from "./setupProblems";

// What a setup reads of a composition.
export type SetupComposition = BootComposition;

export type SetupResult = SuccessOutput | FailureOutput<{ problem: SetupProblem }>;

// Migrates, gives the server's login its rights and creates the first owner, whose key goes to `keyFile`. Safe to run
// again. What can be refused is checked before anything changes. `db` logs in as the owner of the tables, and
// `serverLogin` is undefined when the server uses that login too.
export const setupInstance = async ({
  composition,
  db,
  keyFile,
  report,
  serverLogin
}: {
  composition: SetupComposition;
  db: MaintenanceDb;
  keyFile: string;
  report: (line: string) => void;
  serverLogin: string | undefined;
}): Promise<SetupResult> => {
  const reached = await probe(db);

  if (!reached.ok) {
    return nook({ problem: { cause: reached.cause, code: setupRefusals.databaseUnreachable } });
  }

  if (serverLogin !== undefined && !(await loginExists({ db, login: serverLogin }))) {
    return nook({ problem: { code: setupRefusals.serverLoginMissing, login: serverLogin } });
  }

  if ((await isTaken(keyFile)) && !(await hasOwner(db))) {
    return nook({ problem: { code: setupRefusals.keyFileInTheWay, keyFile } });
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

  const owner = await createFirstOwner({ db, keyFile });

  if (!owner.ok) {
    return nook({ problem: { cause: owner.cause, code: setupRefusals.keyNotWritten, keyFile } });
  }

  report(
    owner.outcome === bootstrapOutcomes.minted
      ? `Created the first owner. Its key is in ${keyFile}`
      : "The instance has an owner, so no key was made."
  );

  return ok();
};
