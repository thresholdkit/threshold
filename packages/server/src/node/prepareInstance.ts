import {
  bootCommands,
  bootRefusals,
  checkRuntimeLogin,
  createDb,
  createFirstOwner,
  describeBootWarning,
  describeCause,
  describeLoginFinding,
  describeOwnerRefusal,
  describeSeedKeyIgnored,
  type FirstOwnerRefusal,
  INSUFFICIENT_PRIVILEGE,
  loginExists,
  type LoginFinding,
  loginPolicies,
  type LoginPolicy,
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
import {
  type FailureOutput,
  type Nullable,
  nook,
  ok,
  type SuccessOutput,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

import type { ServedComposition } from "./servedComposition";

type PrepareInstanceResult = SuccessOutput | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }>;

// The messages of an error can hold values of the settings, so only its code is said.
const describeFailure = (error: unknown) =>
  errorCode(error) === undefined ? "an unexpected error" : describeCause(error);

const describeRefusal = ({
  refusal: { cause, code, tracks },
  setting
}: {
  refusal: { cause?: unknown; code: string; tracks: ReadonlyList<string> };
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

// Asks what is wrong with the rights of the server's login, on a connection as the server makes it, so that one that
// cannot connect is found before anything is served.
const checkServerLogin = async ({
  connection,
  isDatabaseAhead,
  password,
  setting,
  tracks
}: Parameters<typeof createDb>[0] & {
  setting: string;
} & Pick<Parameters<typeof checkRuntimeLogin>[0], "isDatabaseAhead" | "tracks">): Promise<
  SuccessOutput<{ findings: ReadonlyList<LoginFinding> }> | FailureOutput<{ problem: ConfigProblem }>
> => {
  const db = createDb({ connection, password });

  try {
    const reached = await probe(db);

    if (!reached.ok) {
      return nook({ problem: { message: `cannot connect: ${describeCause(reached.cause)}`, setting } });
    }

    return ok({ findings: await checkRuntimeLogin({ db, isDatabaseAhead, tracks }) });
  } catch (error) {
    return nook({ problem: { message: `the login check failed: ${describeFailure(error)}`, setting } });
  } finally {
    await db.destroy();
  }
};

// Migrates or checks the database with the maintenance login, runs the boot checks of the modules, checks the login that
// serves and creates the first owner, before anything is served. `report` takes one line for each thing done and for
// each warning. Its connections are closed when it ends.
export const prepareInstance = async <TenantRef, Kind extends string>({
  composition,
  config: {
    autoMigrate,
    database,
    databaseSettings,
    maintenance,
    maintenanceSettings,
    rootKeyPath,
    seedKeyHash: seedLocation
  },
  loginPolicy,
  maintenancePassword,
  ownerPolicy,
  report,
  seedKeyHash,
  serverPassword
}: {
  composition: ServedComposition<TenantRef, Kind>;
  config: Pick<
    ServerConfig,
    | "autoMigrate"
    | "database"
    | "databaseSettings"
    | "maintenance"
    | "maintenanceSettings"
    | "rootKeyPath"
    | "seedKeyHash"
  >;
  loginPolicy: LoginPolicy;
  maintenancePassword: PoolPassword;
  ownerPolicy: OwnerPolicy;
  report: (line: string) => void;
  // Read from where `config.seedKeyHash` says.
  seedKeyHash: Nullable<Buffer>;
  serverPassword: PoolPassword;
}): Promise<PrepareInstanceResult> => {
  const { isTwoDatabases } = compareDatabases({
    database: database.connection,
    maintenance: maintenance.connection
  });

  if (isTwoDatabases) {
    return nook({
      problems: [
        {
          message: `names two databases at one host and port: ${database.connection.database} for the server and ${maintenance.connection.database} for the maintenance. The start would migrate one and serve the other. Give both the same database.`,
          setting: settingNames.databaseMaintenanceUrl
        }
      ]
    });
  }

  const isOwnLogin = maintenance.connection.user !== database.connection.user;
  const setting = maintenanceSettings.join(", ");
  const serverSetting = databaseSettings.join(", ");
  const db = createDb({ connection: maintenance.connection, password: maintenancePassword });

  try {
    const reached = await probe(db);

    if (!reached.ok) {
      return nook({ problems: [{ message: `cannot connect: ${describeCause(reached.cause)}`, setting }] });
    }

    // The grant of a migrating start needs the server's login.
    if (autoMigrate && isOwnLogin && !(await loginExists({ db, login: database.connection.user }))) {
      return nook({
        problems: [
          {
            message: `the login ${database.connection.user} does not exist. Create it and give it a password.`,
            setting: serverSetting
          }
        ]
      });
    }

    const prepared = await prepareDatabase({
      composition,
      db,
      mode: autoMigrate ? reconcileModes.apply : reconcileModes.check,
      report,
      serverLogin: isOwnLogin ? database.connection.user : undefined
    });

    if (!prepared.ok) {
      return nook({ problems: [describeRefusal({ refusal: prepared, setting })] });
    }

    const checked = await runBootChecks({ modules: composition.modules, now: new Date() });

    for (const warning of checked.warnings) {
      report(describeBootWarning(warning));
    }

    if (!checked.ok) {
      return nook({
        problems: [{ message: `the boot check refused the start: ${checked.code}`, setting: checked.module }]
      });
    }

    const login = await checkServerLogin({
      connection: database.connection,
      isDatabaseAhead: prepared.isDatabaseAhead,
      password: serverPassword,
      setting: serverSetting,
      tracks: composition.tracks
    });

    if (!login.ok) {
      return nook({ problems: [login.problem] });
    }

    const findings = login.findings.map((finding) => ({
      message: `${describeLoginFinding(finding)}: ${finding}`,
      setting: serverSetting
    }));

    const { refusals, warnings } = match(loginPolicy)
      .with(loginPolicies.refuse, () => ({ refusals: findings, warnings: [] }))
      .with(loginPolicies.warn, () => ({ refusals: [], warnings: findings }))
      .exhaustive();

    if (refusals.length > 0) {
      return nook({ problems: refusals });
    }

    for (const { message } of warnings) {
      report(`Warning: ${serverSetting}: ${message}`);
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
      return nook({ problems: [toOwnerProblem({ refusal: owner, rootKeyPath, seedSetting })] });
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
    return nook({ problems: [{ message: `the start failed: ${describeFailure(error)}`, setting }] });
  } finally {
    await db.destroy();
  }
};
