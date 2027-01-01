// The entry of the Community Edition's server. As it starts it migrates the database, and creates the first owner when
// there is none.
import { composition } from "@thresholdkit/community";
import { withDocs } from "@thresholdkit/docs";
import { ownerPolicies, startServer } from "@thresholdkit/server";

import { env } from "./env";

await startServer({ composition: withDocs(composition), env, ownerPolicy: ownerPolicies.onStart });
