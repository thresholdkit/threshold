import type { Composition } from "@thresholdkit/gateway";

import { createSecrets } from "../config/createSecrets";
import { printProblems } from "../config/printProblems";
import { type Environment, readConfig, withSource } from "../config/readConfig";
import { settingNames } from "../config/settingNames";
import { createApp } from "../http/createApp";
import { createThreshold } from "../instance/createThreshold";
import { withDocs } from "../openapi/withDocs";
import { serveApp } from "./serveApp";
import { stopOnSignals } from "./stopOnSignals";

type Output = Pick<Console, "error" | "log">;

// Reads the settings and the secrets, serves the instance over HTTP and stops on the signals that ask it to end. Gives
// nothing when it cannot start, and then it has printed why.
export const startServer = async <TenantRef, Kind extends string>({
  composition,
  output,
  signals,
  sourceNames,
  sources
}: {
  composition: Composition<TenantRef, Kind>;
  output: Output;
  signals?: Parameters<typeof stopOnSignals>[0]["signals"];
  // What the problem of a value calls its source, in the order of `sources`.
  sourceNames?: readonly string[];
  // Of the settings, the strongest first.
  sources: readonly Environment[];
}) => {
  const settings = readConfig(sources, { sourceNames });

  if (!settings.ok) {
    printProblems({ output, problems: settings.problems });
    return;
  }

  const { config, origins } = settings;
  const { setting, source } = origins.passwords.database;
  const passwordSetting = withSource({ sourceName: sourceNames?.[source], text: setting });
  const read = await createSecrets({
    locations: { [settingNames.databasePassword]: config.database.password },
    onReadError: ({ error }) => output.error(`${passwordSetting}: ${error.message}`)
  });

  if (!read.ok) {
    printProblems({
      output,
      problems: read.missing.map(({ error }) => ({ message: error.message, setting: passwordSetting }))
    });
    return;
  }

  const threshold = createThreshold({
    composition,
    config,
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
    const server = await serveApp({
      app: config.apiDocs ? withDocs(app, { composition }) : app,
      draining,
      onError: ({ error }) => output.error(error),
      port: config.port,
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
  }
};
