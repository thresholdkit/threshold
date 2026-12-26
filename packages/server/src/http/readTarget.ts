import type { RouteTarget } from "@thresholdkit/gateway";
import type { Nullable } from "@thresholdkit/utilities";

// The target as the Door reads it. It refuses whatever is not one target, after it has checked the credential.
export const readTarget = ({
  header,
  params,
  target
}: {
  header: Nullable<string>;
  params: Readonly<Record<string, string>>;
  target?: RouteTarget;
}) => {
  if (target === undefined) {
    return header;
  }

  const ofRoute = `${target.kind}:${params[target.param]}`;

  // A header that names another target makes two of them, which reads like a repeated header.
  return header === null || header === ofRoute ? ofRoute : `${ofRoute}, ${header}`;
};
