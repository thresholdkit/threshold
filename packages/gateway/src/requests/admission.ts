import { type FailureOutput, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";

import type { ActionClass } from "../composition/defineAction";
import type { Notice, ThresholdModule } from "../composition/defineThresholdModule";
import type { ScopeChain } from "../structure/defineStructure";

type AdmissionOutput =
  | SuccessOutput<{ notices: readonly Notice[] }>
  | FailureOutput<{ notices: readonly Notice[]; reason: string }>;

// One check at a time, in module order, so that no check runs after a refusal.
export const checkAdmission = async ({
  action,
  actionClass,
  chain,
  modules,
  now
}: {
  action: string;
  actionClass: ActionClass;
  chain: ScopeChain;
  modules: readonly ThresholdModule[];
  now: Date;
}): Promise<AdmissionOutput> => {
  const notices: Notice[] = [];

  for (const { admission } of modules) {
    if (admission === undefined) {
      continue;
    }

    const checked = await admission({ action, actionClass, chain, now });
    notices.push(...checked.notices);

    if (!checked.ok) {
      return nook({ notices, reason: checked.reason });
    }
  }

  return ok({ notices });
};
