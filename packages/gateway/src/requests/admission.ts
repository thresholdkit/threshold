import { type FailureOutput, type SuccessOutput, nook, ok, type ReadonlyList } from "@thresholdkit/utilities";

import type { ActionClass } from "../composition/actionClasses";
import type { Notice, Module } from "../composition/defineModule";
import type { ScopeChain } from "../structure/defineStructure";

type AdmissionOutput =
  | SuccessOutput<{ notices: ReadonlyList<Notice> }>
  | FailureOutput<{ notices: ReadonlyList<Notice>; reason: string }>;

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
  modules: ReadonlyList<Module>;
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
