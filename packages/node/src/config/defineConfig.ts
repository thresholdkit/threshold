/** What `threshold.config.ts` exports. A setting that it leaves out comes from the environment or its default. */
export type ThresholdConfig = {
  /** The origin of the server, with the path prefix that it is served under, if any. Else `THRESHOLD_HOST`. */
  host?: string | undefined;
  /** An API key. Else `THRESHOLD_KEY`. */
  key?: string | undefined;
  /** Sent as `Threshold-Target`. Else `THRESHOLD_TARGET`. */
  target?: string | undefined;
  /** Where `generate` writes, from the directory of the config. */
  structureFile?: string;
};

export const defineConfig = (config: ThresholdConfig) => config;
