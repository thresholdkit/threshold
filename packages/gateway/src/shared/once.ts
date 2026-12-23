import type { Nullable } from "@thresholdkit/utilities";

// Loads on the first call only, and every later call gets the same answer.
export const once = <Value>(load: () => Promise<Value>) => {
  let loaded: Nullable<Promise<Value>> = null;

  return () => (loaded ??= load());
};
