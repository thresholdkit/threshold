import type { RouteDefinition } from "./defineRouter";

import { apiVersions } from "./composedRoutes";
import { outletPath, outletVersions } from "./defineOutlet";

// The document of one version of a set of routes. `prefix` starts every path that it describes, and it is served under
// it, where no module can put a route: a module name has no dot.
const documentOf = ({ name, prefix, version }: { name: string; prefix: string; version: string }) => ({
  name,
  path: `${prefix}/openapi.json`,
  prefix,
  version
});

// Where the API documents are served. The outlet and the modules' routes are versioned apart, so each set has its own,
// and the modules' only when there is a route to describe.
export const apiDocumentRoutes = ({ routes }: { routes: readonly RouteDefinition[] }) => [
  ...Object.values(outletVersions).map((version) =>
    documentOf({ name: `Outlet ${version}`, prefix: `${outletPath}/${version}`, version })
  ),
  ...(routes.length > 0
    ? apiVersions.map((version) => documentOf({ name: `Modules ${version}`, prefix: `/${version}`, version }))
    : [])
];
