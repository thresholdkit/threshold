import type { Settings } from "../client/readSettings";

import { invalidResponse, requestIdOf } from "../api/send";
import { catalogRead } from "../gen/rootApi";
import { parseCatalog } from "./parseCatalog";

// Reads the grants of the catalog, and its version, from the server, or throws a `ThresholdError`.
export const requestCatalog = async (settings: Settings) => {
  const { data, headers, status } = await catalogRead(undefined, { settings });
  const requestId = requestIdOf({ headers, key: settings.key });
  const catalog = parseCatalog(data);

  if (catalog === null) {
    throw invalidResponse({ requestId, status });
  }

  return { ...catalog, requestId, status };
};
