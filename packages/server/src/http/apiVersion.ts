import type { Nullable } from "@thresholdkit/utilities";

import { apiVersions, rootApiPath, rootApiVersions } from "@thresholdkit/gateway";
import { z } from "zod";

// A segment of a path that names a version. It also takes a minus sign and leading zeros, which name no version either.
const versionSegment = z.templateLiteral(["v", z.int()]);

// The versions to name instead of the one that a path asks for, or null when the path asks for no version that is
// missing. The root API and the modules' routes are versioned apart, each in its own place of the path.
export const versionsInstead = (path: string): Nullable<ReadonlyArray<string>> => {
  const [, first = "", second = ""] = path.split("/");
  const [asked, versions]: [string, ReadonlyArray<string>] =
    `/${first}` === rootApiPath ? [second, Object.values(rootApiVersions)] : [first, apiVersions];

  return versionSegment.safeParse(asked).success && !versions.includes(asked) ? versions : null;
};
