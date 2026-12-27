import type { Composition } from "@thresholdkit/gateway";

import { successStatuses } from "@thresholdkit/routes";
import { JSON_CONTENT_TYPE, type ServedComposition, headerNames } from "@thresholdkit/server";
import { Hono } from "hono";

import type { DocumentedComposition } from "./documented";

import { apiDocumentRoutes } from "./apiDocumentRoutes";
import { createApiDocument } from "./createApiDocument";

// Serves the documentation of an instance's API: `GET /threshold/<version>/openapi.json` for the root API,
// and `GET /<version>/openapi.json` for the routes of the modules. Neither asks for a key.
const createDocs = (composition: DocumentedComposition) => {
  const app = new Hono();
  const documents = apiDocumentRoutes(composition);

  for (const { path, prefix, version } of documents) {
    // Made once, so that a request costs nothing and a fault of it stops the start.
    const document = JSON.stringify(createApiDocument({ composition, prefix, version }));
    app.get(path, (c) => c.body(document, successStatuses.ok, { [headerNames.contentType]: JSON_CONTENT_TYPE }));
  }

  return app;
};

/** Gives the composition with the documentation of its API, which `startServer` then serves. */
export const withDocs = <TenantRef, Kind extends string>(
  composition: Composition<TenantRef, Kind>
): ServedComposition<TenantRef, Kind> => ({ ...composition, docs: () => createDocs(composition) });
