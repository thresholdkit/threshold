import {
  createDb,
  describeBootWarning,
  describeCause,
  INSUFFICIENT_PRIVILEGE,
  prepareDatabase,
  probe,
  runBootChecks
} from "@thresholdkit/boot";
import { type PoolPassword, reconcileModes, storageRefusals } from "@thresholdkit/postgres";
import {
  compareDatabases,
  type ConfigProblem,
  errorCode,
  type ServerConfig,
  settingNames
} from "@thresholdkit/settings";
import { type FailureOutput, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";

import type { ServedComposition } from "./servedComposition";

type PrepareInstanceResult = SuccessOutput | FailureOutput<{ problem: ConfigProblem }>;

// The messages of an error can hold values of the settings, so only its code is said.
const describeFailure = (error: unknown) =>
  errorCode(error) === undefined ? "an unexpected error" : describeCause(error);

const describeRefusal = ({
  refusal: { cause, code, tracks },
  setting
}: {
  refusal: { cause?: unknown; code: string; tracks: readonly string[] };
  setting: string;
}): ConfigProblem => {
  const refused = tracks.length === 0 ? code : `${code} (${tracks.join(", ")})`;

  if (code === storageRefusals.migrationsPending) {
    return {
      message: `is off, and the database has migrations to run: ${refused}. Run the setup, or turn it on.`,
      setting: settingNames.autoMigrate
    };
  }

  if (errorCode(cause) === INSUFFICIENT_PRIVILEGE) {
    return {
      message: `the login may not migrate the database: ${refused}. Set it to a login that owns the tables.`,
      setting: settingNames.databaseMaintenanceUrl
    };
  }

  return {
    message: `the database was refused: ${refused}${cause === undefined ? "" : `: ${describeFailure(cause)}`}`,
    setting
  };
};

// Migrates or checks the database with the maintenance login and runs the boot checks of the modules, before anything
// is served. `report` takes one line for each thing done and for each warning. Its connections are closed when it ends.
export const prepareInstance = async <TenantRef, Kind extends string>({
  composition,
  config: { autoMigrate, database, maintenance, maintenanceSettings },
  password,
  report
}: {
  composition: ServedComposition<TenantRef, Kind>;
  config: Pick<ServerConfig, "autoMigrate" | "database" | "maintenance" | "maintenanceSettings">;
  // Of the maintenance login.
  password: PoolPassword;
  report: (line: string) => void;
}): Promise<PrepareInstanceResult> => {
  const { isTwoDatabases } = compareDatabases({
    database: database.connection,
    maintenance: maintenance.connection
  });

  if (isTwoDatabases) {
    return nook({
      problem: {
        message: `names two databases at one host and port: ${database.connection.database} for the server and ${maintenance.connection.database} for the maintenance. The start would migrate one and serve the other. Give both the same database.`,
        setting: settingNames.databaseMaintenanceUrl
      }
    });
  }

  const isOwnLogin = maintenance.connection.user !== database.connection.user;
  const setting = maintenanceSettings.join(", ");
  const db = createDb({ connection: maintenance.connection, password });

  try {
    const reached = await probe(db);

    if (!reached.ok) {
      return nook({ problem: { message: `cannot connect: ${describeCause(reached.cause)}`, setting } });
    }

    const prepared = await prepareDatabase({
      composition,
      db,
      mode: autoMigrate ? reconcileModes.apply : reconcileModes.check,
      report,
      serverLogin: isOwnLogin ? database.connection.user : undefined
    });

    if (!prepared.ok) {
      return nook({ problem: describeRefusal({ refusal: prepared, setting }) });
    }

    const checked = await runBootChecks({ modules: composition.modules, now: new Date() });

    for (const warning of checked.warnings) {
      report(describeBootWarning(warning));
    }

    if (!checked.ok) {
      return nook({
        problem: { message: `the boot check refused the start: ${checked.code}`, setting: checked.module }
      });
    }

    return ok();
  } catch (error) {
    return nook({ problem: { message: `the start failed: ${describeFailure(error)}`, setting } });
  } finally {
    await db.destroy();
  }
};
