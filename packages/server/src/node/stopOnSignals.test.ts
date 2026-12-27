import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { stopOnSignals } from "./stopOnSignals";

const stopSignals = ["SIGTERM", "SIGINT"] as const;

// The handlers are caught and not registered: a real signal would reach the test runner too.
const startHandling = ({ stop = async () => {} } = {}) => {
  const handlers = new Map<unknown, () => Promise<void>>();
  vi.spyOn(process, "on").mockImplementation((signal, handler) => {
    handlers.set(signal, handler as () => Promise<void>);

    return process;
  });
  const off = vi.spyOn(process, "off").mockReturnValue(process);
  const stopped = vi.fn(stop);
  const onError = vi.fn();
  const remove = stopOnSignals({ onError, server: { stop: stopped } });

  return { handlers, off, onError, remove, stop: stopped };
};

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("stopOnSignals", () => {
  it.each(stopSignals)("stops the server on %s and does not end the process", async (signal) => {
    const exit = vi.spyOn(process, "exit");
    const { handlers, onError, stop } = startHandling();

    await handlers.get(signal)?.();

    expect(stop).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("tells about a stop that fails and makes the process end with 1", async () => {
    const failure = new Error("the pool did not close");
    const { handlers, onError } = startHandling({
      stop: async () => {
        throw failure;
      }
    });

    await handlers.get("SIGTERM")?.();

    expect(onError).toHaveBeenCalledWith({ error: failure });
    expect(process.exitCode).toBe(1);
  });

  it("takes its handlers away again", () => {
    const { handlers, off, remove } = startHandling();

    remove();

    expect(off.mock.calls).toStrictEqual(stopSignals.map((signal) => [signal, handlers.get(signal)]));
  });
});
