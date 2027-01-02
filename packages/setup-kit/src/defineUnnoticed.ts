import type { Environment, Origin } from "@thresholdkit/settings";
import type { ReadonlyList } from "@thresholdkit/utilities";

// Whether a value could go unnoticed: a variable left over from another project, or `.env` beside arguments. A variable
// that the file holds too is the file's.
export const defineUnnoticed =
  ({
    env,
    file,
    hasArguments,
    isFileNamed,
    sources
  }: {
    env: Environment;
    file: Environment;
    hasArguments: boolean;
    isFileNamed: boolean;
    sources: ReadonlyList<Environment>;
  }) =>
  ({ setting, source }: Origin) => {
    const values = sources[source];
    const isOfFile = values === file || (values === env && env[setting] === file[setting]);

    return isOfFile ? hasArguments && !isFileNamed : values === env;
  };
