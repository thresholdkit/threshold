// The entry of the Community Edition's server. It does not migrate the database or create the first owner.
import { composition } from "@thresholdkit/community";
import { withDocs } from "@thresholdkit/docs";
import { startServer } from "@thresholdkit/server";

import { env } from "./env";

await startServer({ composition: withDocs(composition), env });
