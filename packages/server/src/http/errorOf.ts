import type { ErrorDefinition } from "@thresholdkit/gateway";

// The declaration behind a code that was answered. A code without one is a fault of the server.
export const errorOf = ({ code, errors }: { code: string; errors: ReadonlyArray<ErrorDefinition> }) => {
  const error = errors.find((declared) => declared.code === code);

  if (error === undefined) {
    throw new Error(`The error "${code}" is not declared`);
  }

  return error;
};
