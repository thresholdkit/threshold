import { nook, ok } from "@thresholdkit/utilities";

import type { BootComposition } from "./bootComposition";

type BootWarning = { module: string; warning: string };

export const describeBootWarning = ({ module, warning }: BootWarning) => `Warning: ${module}: ${warning}`;

// The boot check of every module, one after the other in module order. The first refusal ends it, with the warnings
// of the modules before it.
export const runBootChecks = async ({ modules, now }: { modules: BootComposition["modules"]; now: Date }) => {
  const warnings: BootWarning[] = [];

  for (const { bootCheck, name } of modules) {
    const checked = await bootCheck?.({ now });

    if (checked === undefined) {
      continue;
    }

    if (!checked.ok) {
      return nook({ code: checked.code, module: name, warnings });
    }

    warnings.push(...checked.warnings.map((warning) => ({ module: name, warning })));
  }

  return ok({ warnings });
};
