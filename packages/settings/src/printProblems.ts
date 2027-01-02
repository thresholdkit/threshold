import type { ReadonlyList } from "@thresholdkit/utilities";

import type { ConfigProblem } from "./readConfig";

// Expected problems, so no stack trace.
export const printProblems = ({
  output,
  problems
}: {
  output: Pick<Console, "error">;
  problems: ReadonlyList<ConfigProblem>;
}) => {
  for (const { message, setting } of problems) {
    output.error(`${setting}: ${message}`);
  }
};
