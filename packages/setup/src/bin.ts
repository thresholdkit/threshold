#!/usr/bin/env node
// The `threshold-setup` command: the setup for the composition of the Community Edition, with no modules and no tenants.
import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { z } from "zod";

import { runSetupCommand } from "./runSetupCommand";

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

process.exitCode = await runSetupCommand({ composition });
