import { toSafeListener } from "@thresholdkit/utilities";

import type { ServedApp } from "./serveApp";

const stopSignals = ["SIGTERM", "SIGINT"] as const;

// Stops the server when the process is asked to end. A further signal joins the stop under way. It never ends the
// process: that happens once nothing is open. Returns a function that takes the handlers away.
export const stopOnSignals = ({
  onError,
  server,
  signals = process
}: {
  onError: (a: { error: Error }) => void;
  server: Pick<ServedApp, "stop">;
  // Where the signals arrive, when it is not the process.
  signals?: Pick<NodeJS.EventEmitter, "off" | "on">;
}) => {
  const report = toSafeListener(onError);
  const stop = async () => {
    try {
      await server.stop();
    } catch (error) {
      process.exitCode = 1;
      report({ error: error instanceof Error ? error : new Error("The server did not stop", { cause: error }) });
    }
  };

  for (const signal of stopSignals) {
    signals.on(signal, stop);
  }

  return () => {
    for (const signal of stopSignals) {
      signals.off(signal, stop);
    }
  };
};
