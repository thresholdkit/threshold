import { MAX_ACTIVE_APPLIES } from "@thresholdkit/engine";
import { z } from "zod";

import { settingNames } from "./settingNames";
import { portSchema, wholeNumber } from "./wholeNumber";

// An apply holds one connection for its transaction and takes a second one to check the caller again.
const CONNECTIONS_PER_APPLY = 2;
const CONNECTIONS_FOR_REQUESTS = 1;
// Fewer would let the applies take every connection, and no other request would get an answer.
const MIN_POOL_SIZE = MAX_ACTIVE_APPLIES * CONNECTIONS_PER_APPLY + CONNECTIONS_FOR_REQUESTS;
// Leaves a few connections for requests while every apply slot is taken.
export const DEFAULT_POOL_SIZE = 10;
export const DEFAULT_PORT = 3000;
export const DEFAULT_API_DOCS = true;
export const DEFAULT_AUTO_MIGRATE = true;

const flag = z.stringbool({ error: "must be true or false" });

// The settings of an instance that say nothing of its database connections.
export const instanceSchemas = {
  [settingNames.apiDocs]: flag,
  [settingNames.autoMigrate]: flag,
  [settingNames.databasePoolSize]: wholeNumber({
    message: `must be a whole number of at least ${MIN_POOL_SIZE}`,
    min: MIN_POOL_SIZE
  }),
  [settingNames.port]: portSchema,
  [settingNames.rootKeyPath]: z.string()
} as const;
