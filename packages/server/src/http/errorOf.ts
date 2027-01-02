import type { ErrorDefinition } from "@thresholdkit/gateway";
import type { ReadonlyList } from "@thresholdkit/utilities";

// The declaration behind a code that was answered. A code without one is a fault of the server.
export const errorOf = ({ code, errors }: { code: string; errors: ReadonlyList<ErrorDefinition> }) => {
  const error = errors.find((declared) => declared.code === code);

  if (error === undefined) {
    throw new Error(`The error "${code}" is not declared`);
  }

  return error;
};
