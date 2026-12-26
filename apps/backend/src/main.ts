// The start of the Community Edition. It does not migrate the database or create the first owner.
import { runStartCommand } from "@thresholdkit/server";

import { composition } from "./composition";

process.exitCode = await runStartCommand({ composition });
