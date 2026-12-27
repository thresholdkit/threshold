import type { Composition } from "@thresholdkit/gateway";

import { serveStatic } from "@hono/node-server/serve-static";
import { swaggerUI } from "@hono/swagger-ui";
import { successStatuses } from "@thresholdkit/routes";
import { JSON_CONTENT_TYPE, type ServedComposition, headerNames } from "@thresholdkit/server";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
// The package has no exports map, so Node needs the extension. Its entry would load the browser bundle.
// eslint-disable-next-line import/extensions
import getSwaggerUiPath from "swagger-ui-dist/absolute-path.js";

import type { DocumentedComposition } from "./documented";

import { apiDocumentRoutes } from "./apiDocumentRoutes";
import { createApiDocument } from "./createApiDocument";

// Outside the API version, so no module can take it.
const PAGE_PATH = "/docs";
// The page asks for these under a `swagger-ui-dist` folder of the path it is given.
const PAGE_FILES = ["swagger-ui-bundle.js", "swagger-ui-standalone-preset.js", "swagger-ui.css"];

// A key may be typed into the page, so it loads and calls nothing but this server, and no other page may frame it.
// The script that starts the page is inline and takes no nonce, the page sets styles on its elements, and its icons
// are data URLs.
const pageHeaders = secureHeaders({
  contentSecurityPolicy: {
    baseUri: ["'none'"],
    connectSrc: ["'self'"],
    defaultSrc: ["'none'"],
    formAction: ["'none'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", "data:"],
    scriptSrc: ["'self'", "'unsafe-inline'"],
    styleSrc: ["'self'", "'unsafe-inline'"]
  },
  // It would bind the whole host of a proxy to HTTPS, which is not for this page to say.
  strictTransportSecurity: false,
  xFrameOptions: "DENY"
});

// Serves the documentation of an instance's API: `GET /threshold/<version>/openapi.json` for the root API,
// `GET /<version>/openapi.json` for the routes of the modules, and a page at `GET /docs` that shows them and sends
// requests to this server. None of them asks for a key.
const createDocs = (composition: DocumentedComposition) => {
  const app = new Hono();
  const documents = apiDocumentRoutes(composition);

  for (const { path, prefix, version } of documents) {
    // Made once, so that a request costs nothing and a fault of it stops the start.
    const document = JSON.stringify(createApiDocument({ composition, prefix, version }));
    app.get(path, (c) => c.body(document, successStatuses.ok, { [headerNames.contentType]: JSON_CONTENT_TYPE }));
  }

  app.get(
    PAGE_PATH,
    pageHeaders,
    swaggerUI({
      baseUrl: PAGE_PATH,
      title: "Threshold API",
      urls: documents.map(({ name, path }) => ({ name, url: path })),
      // Without it the page sends the address of the document to a validator of another host.
      validatorUrl: "none"
    })
  );
  const root = getSwaggerUiPath();

  for (const file of PAGE_FILES) {
    app.get(`${PAGE_PATH}/swagger-ui-dist/${file}`, serveStatic({ path: file, root }));
  }

  return app;
};

/** Gives the composition with the documentation of its API, which `startServer` then serves. */
export const withDocs = <TenantRef, Kind extends string>(
  composition: Composition<TenantRef, Kind>
): ServedComposition<TenantRef, Kind> => ({ ...composition, docs: () => createDocs(composition) });
