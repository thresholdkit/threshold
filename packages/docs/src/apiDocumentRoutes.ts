import { apiVersions, type Composition, rootApiPath, rootApiVersions } from "@thresholdkit/gateway";

// The document of one version of a set of routes. `prefix` starts every path that it describes, and it is served under
// it, where no module can put a route: a module name has no dot.
const documentOf = ({ name, prefix, version }: { name: string; prefix: string; version: string }) => ({
  name,
  path: `${prefix}/openapi.json`,
  prefix,
  version
});

// Where the API documents are served. The root API and the modules' routes are versioned apart, so each set has its own,
// and the modules' only when there is a route to describe.
export const apiDocumentRoutes = ({ router }: Pick<Composition<unknown, string>, "router">) => [
  ...Object.values(rootApiVersions).map((version) =>
    documentOf({ name: `Root API ${version}`, prefix: `${rootApiPath}/${version}`, version })
  ),
  ...apiVersions
    .map((version) => documentOf({ name: `Modules ${version}`, prefix: `/${version}`, version }))
    .filter(({ prefix }) => router.getRoutes().some(({ path }) => path.startsWith(`${prefix}/`)))
];
