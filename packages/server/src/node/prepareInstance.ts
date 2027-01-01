import {
  bootCommands,
  bootRefusals,
  createDb,
  createFirstOwner,
  describeBootWarning,
  describeCause,
  describeOwnerRefusal,
  describeSeedKeyIgnored,
  type FirstOwnerRefusal,
  INSUFFICIENT_PRIVILEGE,
  type OwnerPolicy,
  prepareDatabase,
  probe,
  runBootChecks
} from "@thresholdkit/boot";
import { bootstrapOutcomes } from "@thresholdkit/gateway";
import { type PoolPassword, reconcileModes, storageRefusals } from "@thresholdkit/postgres";
import {
  compareDatabases,
  type ConfigProblem,
  errorCode,
  type ServerConfig,
  settingNames
} from "@thresholdkit/settings";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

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

const toOwnerProblem = ({
  refusal,
  rootKeyPath,
  seedSetting
}: {
  refusal: FirstOwnerRefusal;
  rootKeyPath: string | undefined;
  // The setting that gave the hash of the seed key.
  seedSetting: string;
}) => {
  const message = describeOwnerRefusal(refusal);

  return match(refusal.code)
    .returnType<ConfigProblem>()
    .with(bootRefusals.keyFileInTheWay, bootRefusals.keyNotWritten, () => ({
      message: `${rootKeyPath} ${message}`,
      setting: settingNames.rootKeyPath
    }))
    .with(bootRefusals.loginNotOwner, () => ({ message, setting: settingNames.databaseMaintenanceUrl }))
    .with(bootRefusals.notBootstrapped, () => ({
      message: `${message} Run the setup with it.`,
      setting: settingNames.seedKeyHash
    }))
    .with(bootRefusals.rootKeyOutputMissing, () => ({
      message: `${message} Give a path for the first key, or ${settingNames.seedKeyHash}.`,
      setting: settingNames.rootKeyPath
    }))
    .with(bootRefusals.seedKeyInactive, () => ({ message, setting: seedSetting }))
    .with(bootRefusals.seedKeyRequired, () => ({ message, setting: settingNames.seedKeyHash }))
    .exhaustive();
};

// Migrates or checks the database with the maintenance login, runs the boot checks of the modules and creates the first
// owner, before anything is served. `report` takes one line for each thing done and for each warning. Its connections
// are closed when it ends.
export const prepareInstance = async <TenantRef, Kind extends string>({
  composition,
  config: { autoMigrate, database, maintenance, maintenanceSettings, rootKeyPath, seedKeyHash: seedLocation },
  ownerPolicy,
  password,
  report,
  seedKeyHash
}: {
  composition: ServedComposition<TenantRef, Kind>;
  config: Pick<
    ServerConfig,
    "autoMigrate" | "database" | "maintenance" | "maintenanceSettings" | "rootKeyPath" | "seedKeyHash"
  >;
  ownerPolicy: OwnerPolicy;
  // Of the maintenance login.
  password: PoolPassword;
  report: (line: string) => void;
  // Read from where `config.seedKeyHash` says.
  seedKeyHash: Nullable<Buffer>;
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

    const seedSetting = seedLocation?.setting ?? settingNames.seedKeyHash;
    const owner = await createFirstOwner({
      command: bootCommands.start,
      db,
      keyFile: rootKeyPath ?? null,
      ownerPolicy,
      seedKeyHash
    });

    if (!owner.ok) {
      return nook({ problem: toOwnerProblem({ refusal: owner, rootKeyPath, seedSetting }) });
    }

    match(owner)
      .with({ outcome: bootstrapOutcomes.minted }, () =>
        report(`Created the first owner. Its key is in ${rootKeyPath}`)
      )
      .with({ outcome: bootstrapOutcomes.seeded }, () => report("Created the first owner, with the seed key."))
      .with({ outcome: bootstrapOutcomes.alreadyBootstrapped, seedKeyIgnored: P.select() }, (seedKeyIgnored) => {
        if (seedKeyIgnored) {
          report(describeSeedKeyIgnored(seedSetting));
        }
      })
      .exhaustive();

    return ok();
  } catch (error) {
    return nook({ problem: { message: `the start failed: ${describeFailure(error)}`, setting } });
  } finally {
    await db.destroy();
  }
};
