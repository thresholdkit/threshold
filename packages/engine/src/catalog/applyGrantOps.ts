import { applyErrorCodes, pathSegmentKinds } from "@thresholdkit/domain";
import { type Op, normalizeGrant } from "@thresholdkit/migration-protocol";
import { nook, ok } from "@thresholdkit/utilities";

import type { ApplyOpResult } from "./applyOp";
import type { CatalogModel } from "./readCatalogModel";

import { descriptionIssues, keyIssues, specIssues } from "./grantIssues";

export const applyGrantCreate = ({ catalog, op }: { catalog: CatalogModel; op: Op }): ApplyOpResult => {
  const { description, key, spec } = op;
  const path = [{ key, kind: pathSegmentKinds.grant }];
  const invalid = `The grant "${key}" is not valid`;
  const badKey = keyIssues({ key, path });

  if (badKey.length > 0) {
    return nook({ code: applyErrorCodes.invalidConfiguration, detail: invalid, issues: badKey });
  }

  // An own property only: a grant may be named like a member of Object.prototype.
  if (Object.hasOwn(catalog.grants, key)) {
    return nook({ code: applyErrorCodes.alreadyExists, detail: `"${key}" already exists as a grant`, path });
  }

  const issues = [...descriptionIssues({ description, path }), ...specIssues({ path, spec })];

  if (issues.length > 0) {
    return nook({ code: applyErrorCodes.invalidConfiguration, detail: invalid, issues });
  }

  return ok({ catalog: { ...catalog, grants: { ...catalog.grants, [key]: normalizeGrant(spec) } }, warnings: [] });
};
