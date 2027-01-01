// The entry of the Community Edition's server. As it starts it migrates the database, and creates the first owner when
// there is none.
import { composition } from "@thresholdkit/community";
import { withDocs } from "@thresholdkit/docs";
import { loginPolicies, ownerPolicies, startServer } from "@thresholdkit/server";

import { env } from "./env";

await startServer({
  composition: withDocs(composition),
  env,
  loginPolicy: loginPolicies.warn,
  ownerPolicy: ownerPolicies.onStart
});
