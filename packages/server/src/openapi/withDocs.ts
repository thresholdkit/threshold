import { apiDocumentRoutes, successStatuses } from "@thresholdkit/gateway";

import type { App } from "../http/createApp";
import type { Threshold } from "../instance/createThreshold";

import { JSON_CONTENT_TYPE } from "../http/contentTypes";
import { headerNames } from "../http/headerNames";
import { createApiDocument } from "./createApiDocument";

// Adds the documentation of an instance's API to an app: `GET /threshold/<version>/openapi.json` for the outlet, and
// `GET /<version>/openapi.json` for the routes of the modules. Neither asks for a key.
export const withDocs = (app: App, { composition }: { composition: Threshold["composition"] }) => {
  for (const { path, prefix, version } of apiDocumentRoutes(composition)) {
    // Made once, so that a request costs nothing and a fault of it stops the start.
    const document = JSON.stringify(createApiDocument({ composition, prefix, version }));
    app.get(path, (c) => c.body(document, successStatuses.ok, { [headerNames.contentType]: JSON_CONTENT_TYPE }));
  }

  return app;
};
