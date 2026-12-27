import type { ApplyResult } from "@thresholdkit/gateway";

const CUT_OFF = "The apply was cut off";

type Messages = Extract<ApplyResult, { ok: true }>["messages"];

const toError = (error: unknown) => (error instanceof Error ? error : new Error(CUT_OFF, { cause: error }));

// The failure of an apply reaches the server twice: when the apply ends, and when the client has read that far. This
// reports each error once.
export const createFailureReport = (onError: (error: Error) => void) => {
  const reported = new Set<unknown>();

  return (error: unknown) => {
    if (!reported.has(error)) {
      reported.add(error);
      onError(toError(error));
    }
  };
};

// The messages of an apply as one JSON line each. A message is asked for only when the client has taken the one before.
// The apply runs on its own, so a slow client does not hold its transaction. `signal` says that the client is gone,
// which also `leave` does, and then the apply rolls back, unless it has passed its last check before the commit. So a
// stream that is cut off does not say whether the apply committed.
export const toLines = ({
  leave,
  messages,
  report,
  signal
}: {
  leave: AbortController;
  messages: Messages;
  report: (error: unknown) => void;
  signal: AbortSignal;
}) => {
  const iterator = messages[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  // The stream ends with an error, never as a complete one. The cause goes to `report` only.
  const cutOff = (controller: ReadableStreamDefaultController<Uint8Array>) => controller.error(new Error(CUT_OFF));
  // An unexpected error can surface only here once nobody reads.
  const stop = async () => {
    try {
      await iterator.return?.();
    } catch (error) {
      report(error);
    }
  };

  return new ReadableStream<Uint8Array>(
    {
      cancel: () => leave.abort(),
      pull: async (controller) => {
        try {
          const next = await iterator.next();

          if (signal.aborted) {
            cutOff(controller);
          } else if (next.done) {
            controller.close();
          } else {
            controller.enqueue(encoder.encode(`${JSON.stringify(next.value)}\n`));
          }
        } catch (error) {
          report(error);
          cutOff(controller);
        }
      },
      start: async (controller) => {
        const abandon = async () => {
          cutOff(controller);
          await stop();
        };

        // An abort that happened already, while the body was read, fires no event. The apply is then never started.
        if (signal.aborted) {
          await abandon();

          return;
        }

        signal.addEventListener("abort", abandon, { once: true });
      }
    },
    // Nothing is read ahead, so an error never discards a line that was not sent.
    { highWaterMark: 0 }
  );
};
