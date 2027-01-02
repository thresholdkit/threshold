import { describeCause, type OwnerPolicy } from "@thresholdkit/boot";
import { type Environment, type Origin, errorCode } from "@thresholdkit/settings";
import { type Nullable, nook, ok, unique, type ReadonlyList } from "@thresholdkit/utilities";

import type { AddressTarget } from "./setupPrompts";

import { openMaintenance, readConnection } from "./connectFromSettings";
import { describeProblem } from "./describeProblem";
import { describeTarget } from "./describeTarget";
import { type SetupComposition, setupInstance } from "./setupInstance";
import { setupActions } from "./setupProblems";

// The settings that gave the values, each once.
export const settingsOf = (origins: readonly Origin[]) => unique(origins.map(({ setting }) => setting));

// The setup with everything said by settings, which asks nothing: migrates with the maintenance login, gives the
// server's login its rights and creates the first owner as `ownerPolicy` says.
export const setupFromSettings = async ({
  composition,
  confirm,
  keyFile,
  ownerPolicy,
  report,
  seedKeyHash,
  seedKeyName,
  sourceNames = [],
  sources
}: {
  composition: SetupComposition;
  // Asked before anything is opened or changed.
  confirm?: (plan: { origins: ReadonlyList<Origin>; target: Omit<AddressTarget, "settings"> }) => Promise<boolean>;
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  report: (line: string) => void;
  // Read from the sources with `readSeedKeyHash`, before this is called.
  seedKeyHash: Nullable<Buffer>;
  // The setting of the seed key and where it came from, when there is one.
  seedKeyName?: string;
  // What a problem of a value calls its source.
  sourceNames?: ReadonlyList<string>;
  // The strongest first.
  sources: ReadonlyList<Environment>;
}) => {
  const connection = readConnection({ action: setupActions.setup, sourceNames, sources });

  if (!connection.ok) {
    return connection;
  }

  const { database, maintenance, namedSettings, origins, passwordSetting, target } = connection;
  const serverLogin = database.connection.user === maintenance.connection.user ? undefined : database.connection.user;

  report(`Setting up ${describeTarget(target).join("; ")}.`);

  const agreed = await confirm?.({
    origins: [...origins.database, ...origins.maintenance],
    target: { ...target, serverLogin }
  });

  if (agreed === false) {
    report("Nothing was changed.");

    return ok();
  }

  const opened = await openMaintenance({ maintenance, passwordSetting, report });

  if (!opened.ok) {
    return opened;
  }

  const { db } = opened;
  // Where the connection comes from, for a problem with it.
  const source = namedSettings(origins.maintenance);

  try {
    const result = await setupInstance({
      composition,
      db,
      keyFile,
      ownerPolicy,
      report,
      seedKeyHash,
      seedKeyName,
      serverLogin
    });

    return result.ok
      ? ok()
      : nook({
          problems: [
            describeProblem({
              problem: result.problem,
              seedKeyName,
              serverSource: namedSettings(origins.database),
              source
            })
          ]
        });
  } catch (error) {
    if (errorCode(error) === undefined) {
      throw error;
    }

    return nook({ problems: [{ message: `the setup failed: ${describeCause(error)}`, setting: source }] });
  } finally {
    await db.destroy();
  }
};
