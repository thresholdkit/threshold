// What the server is started with, made from the checked variables of the environment. An app adds its own beside it.
import { createEnv } from "@t3-oss/env-core";
import { serverEnv } from "@thresholdkit/settings";

export const env = createEnv({ ...serverEnv, runtimeEnv: process.env });
