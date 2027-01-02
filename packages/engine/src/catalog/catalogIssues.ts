import type { CatalogIssueCode } from "@thresholdkit/domain";
import type { IssuePath, ProtocolIssue } from "@thresholdkit/migration-protocol";

export const toIssue = ({
  code,
  message,
  params,
  path
}: {
  code: CatalogIssueCode;
  message: string;
  params: ProtocolIssue["params"];
  path: IssuePath;
}): ProtocolIssue => ({ code, message, params, path });
