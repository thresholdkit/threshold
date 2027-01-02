import { applyErrorCodes, pathSegmentKinds } from "@thresholdkit/domain";
import { type GrantCreateOp, type GrantRenameOp, normalizeGrant } from "@thresholdkit/migration-protocol";
import { nook, ok } from "@thresholdkit/utilities";

import type { ApplyOpResult } from "./applyOp";
import type { CatalogModel } from "./readCatalogModel";

import { descriptionIssues, keyIssues, specIssues } from "./grantIssues";

export const applyGrantCreate = ({ catalog, op }: { catalog: CatalogModel; op: GrantCreateOp }): ApplyOpResult => {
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

// The definition keeps its identity: only the key that the catalog shows changes.
export const applyGrantRename = ({ catalog, op }: { catalog: CatalogModel; op: GrantRenameOp }): ApplyOpResult => {
  const { from, to } = op;
  const fromPath = [{ key: from, kind: pathSegmentKinds.grant }];
  const toPath = [{ key: to, kind: pathSegmentKinds.grant }];

  // An own property only, as for a create.
  if (!Object.hasOwn(catalog.grants, from)) {
    return nook({
      code: applyErrorCodes.unknownReference,
      detail: `"${from}" is not a grant of this version`,
      path: fromPath
    });
  }

  const badKey = keyIssues({ key: to, path: toPath });

  if (badKey.length > 0) {
    return nook({
      code: applyErrorCodes.invalidConfiguration,
      detail: `The grant "${to}" is not valid`,
      issues: badKey
    });
  }

  // Also refuses a rename to the same key.
  if (Object.hasOwn(catalog.grants, to)) {
    return nook({ code: applyErrorCodes.alreadyExists, detail: `"${to}" already exists as a grant`, path: toPath });
  }

  const grants = Object.fromEntries(
    Object.entries(catalog.grants).map(([key, grant]) => [key === from ? to : key, grant])
  );

  return ok({ catalog: { ...catalog, grants }, warnings: [] });
};
