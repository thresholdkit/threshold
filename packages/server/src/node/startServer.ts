import type { LoginPolicy, OwnerPolicy } from "@thresholdkit/boot";

import { printProblems, readSecrets, readSeedKeyHash, type ServerConfig, settingNames } from "@thresholdkit/settings";

import type { ServedComposition } from "./servedComposition";

import { createApp } from "../http/createApp";
import { createThreshold } from "../instance/createThreshold";
import { prepareInstance } from "./prepareInstance";
import { serveApp } from "./serveApp";
import { stopOnSignals } from "./stopOnSignals";

type Output = Pick<Console, "error" | "log">;

const exitCodes = { failed: 1 } as const;

// Reads the secrets, prepares the database, checks the login that serves as `loginPolicy` says, creates the first owner
// as `ownerPolicy` says, serves the instance over HTTP and stops on the signals that ask it to end.
// Gives nothing when it cannot start, and then it has printed why and set the exit code of the process.
export const startServer = async <TenantRef, Kind extends string>({
  composition,
  env,
  gracePeriodMs,
  loginPolicy,
  output = console,
  ownerPolicy,
  signals
}: {
  composition: ServedComposition<TenantRef, Kind>;
  // What `createEnv` made of the variables of the environment with `serverEnv`.
  env: ServerConfig;
  // How long a stop still takes new requests. The default is 5 seconds.
  gracePeriodMs?: number;
  // What a start does about a login of the server that row level security does not hold. It has no default.
  loginPolicy: LoginPolicy;
  output?: Output;
  // Whether a start may create the first owner. It has no default.
  ownerPolicy: OwnerPolicy;
  signals?: Parameters<typeof stopOnSignals>[0]["signals"];
}) => {
  const read = await readSecrets({
    locations: {
      [settingNames.databaseMaintenancePassword]: env.maintenance.password,
      [settingNames.databasePassword]: env.database.password
    },
    onReadError: ({ message, setting }) => output.error(`${setting}: ${message}`)
  });

  if (!read.ok) {
    printProblems({
      output,
      // With one login both passwords are in one place, which is named once.
      problems: read.missing.flatMap(({ message, setting }, index) =>
        read.missing.findIndex((other) => other.setting === setting) === index ? [{ message, setting }] : []
      )
    });
    process.exitCode = exitCodes.failed;
    return;
  }

  const seed = await readSeedKeyHash(env.seedKeyHash);

  if (!seed.ok) {
    printProblems({ output, problems: [seed.problem] });
    process.exitCode = exitCodes.failed;
    return;
  }

  const prepared = await prepareInstance({
    composition,
    config: env,
    loginPolicy,
    maintenancePassword: () => read.secrets.get(settingNames.databaseMaintenancePassword),
    ownerPolicy,
    report: (line) => output.log(line),
    seedKeyHash: seed.seedKeyHash,
    serverPassword: () => read.secrets.get(settingNames.databasePassword)
  });

  if (!prepared.ok) {
    printProblems({ output, problems: prepared.problems });
    process.exitCode = exitCodes.failed;
    return;
  }

  const threshold = createThreshold({
    composition,
    config: env,
    onPoolError: (error) => output.error(error.message),
    secrets: read.secrets
  });
  const draining = new AbortController();
  const app = createApp({
    isDraining: () => draining.signal.aborted,
    onError: ({ error, requestId }) => output.error(`Request ${requestId} failed`, error),
    threshold
  });

  try {
    if (env.apiDocs && composition.docs) {
      app.route("/", composition.docs());
    }

    const server = await serveApp({
      app,
      draining,
      gracePeriodMs,
      onError: ({ error }) => output.error(error),
      port: env.port,
      threshold
    });

    stopOnSignals({ onError: ({ error }) => output.error(error), server, signals });
    output.log(`Listening on port ${server.port}`);

    return server;
  } catch (error) {
    await threshold.close();
    printProblems({
      output,
      problems: [{ message: error instanceof Error ? error.message : String(error), setting: settingNames.port }]
    });
    process.exitCode = exitCodes.failed;
  }
};
