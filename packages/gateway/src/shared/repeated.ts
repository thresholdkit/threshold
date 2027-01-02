import { unique } from "@thresholdkit/utilities";

// The names that are listed more than once.
export const repeated = (names: ReadonlyArray<string>) =>
  unique(names.filter((name, index) => names.indexOf(name) !== index));
