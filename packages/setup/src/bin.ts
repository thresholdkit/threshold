#!/usr/bin/env node
// The `threshold-setup` command: the setup for the composition of the Community Edition.
import { composition } from "@thresholdkit/community";
import { ownerPolicies, runSetupCommand } from "@thresholdkit/setup-kit";

await runSetupCommand({ composition, name: "threshold-setup", ownerPolicy: ownerPolicies.onStart });
