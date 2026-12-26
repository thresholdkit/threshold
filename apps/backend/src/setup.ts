// The setup entry of the Community Edition: it prepares a PostgreSQL server for this app's composition.
import { runSetupCommand } from "@thresholdkit/setup";

import { composition } from "./composition";

process.exitCode = await runSetupCommand({ composition });
