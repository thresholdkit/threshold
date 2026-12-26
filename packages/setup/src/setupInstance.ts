import { bootstrapOutcomes, bootstrapOwner } from "@thresholdkit/gateway";
import {
  type ComponentDescriptor,
  type MaintenanceDb,
  prepareStorage,
  reconcileModes,
  type TrackScoping,
  trackStates
} from "@thresholdkit/postgres";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";

import { probe } from "./connection";
import { hasOwner } from "./firstOwner";
import { loginExists } from "./roleCatalog";
import { isTaken, writeSecretFile } from "./secretFile";
import { grantServerRights } from "./serverRights";
import { setupRefusals, type SetupProblem } from "./setupProblems";

// What a setup reads of a composition.
export type SetupComposition = {
  tenancy: { scoping: Nullable<TrackScoping> };
  tracks: readonly ComponentDescriptor[];
};

export type SetupResult = SuccessOutput | FailureOutput<{ problem: SetupProblem }>;

const migrationLines = {
  [trackStates.codeAhead]: "Migrated the database.",
  [trackStates.current]: "The database is up to date.",
  [trackStates.databaseAhead]: "The database is newer than this version, so nothing was migrated."
} as const;

const createFirstOwner = async ({
  db,
  keyFile,
  report
}: {
  db: MaintenanceDb;
  keyFile: string;
  report: (line: string) => void;
}): Promise<SetupResult> => {
  const writeFailures: unknown[] = [];

  try {
    const answer = await bootstrapOwner({
      db,
      deliver: async (key) => {
        try {
          await writeSecretFile({ content: key, path: keyFile });
        } catch (error) {
          writeFailures.push(error);
          throw error;
        }
      },
      seedKeyHash: null
    });

    report(
      answer.ok && answer.outcome === bootstrapOutcomes.minted
        ? `Created the first owner. Its key is in ${keyFile}`
        : "The instance has an owner, so no key was made."
    );

    return ok();
  } catch (error) {
    if (writeFailures.includes(error)) {
      return nook({ problem: { cause: error, code: setupRefusals.keyNotWritten, keyFile } });
    }

    throw error;
  }
};

// Migrates, gives the server's login its rights and creates the first owner, whose key goes to `keyFile`. Safe to run
// again. What can be refused is checked before anything changes. `db` logs in as the owner of the tables, and
// `serverLogin` is undefined when the server uses that login too.
export const setupInstance = async ({
  composition: { tenancy, tracks },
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

  const prepared = await prepareStorage({
    components: tracks,
    db,
    mode: reconcileModes.apply,
    scoping: tenancy.scoping
  });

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

  report(migrationLines[prepared.state]);

  if (serverLogin === undefined) {
    report("Warning: the server logs in as the owner of the tables, so row level security does not protect it.");
  } else {
    await grantServerRights({ db, login: serverLogin, tracks });
    report(`Gave ${serverLogin} the rights of a server.`);
  }

  return createFirstOwner({ db, keyFile, report });
};
