// A stand-in for the server, over a socket. `apps/backend` proves the same requests against a real one.
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { it } from "vite-plus/test";

const OK = 200;

type Answer = {
  body: string;
  headers?: Record<string, string>;
  // Closes the connection after the body, which is shorter than its `Content-Length`.
  isCutOff?: boolean;
  status?: number;
};

export type CatalogServer = {
  readonly host: string;
  // What the server has received.
  readonly requests: { headers: IncomingHttpHeaders; url: string }[];
  answer: Answer;
};

export const catalogOf = (grants: object): Answer => ({ body: JSON.stringify({ grants, version: 1 }) });

export const startCatalogServer = async () => {
  const requests: CatalogServer["requests"] = [];
  const state: { answer: Answer; requests: typeof requests } = { answer: catalogOf({}), requests };
  const server = createServer((request, response) => {
    state.requests.push({ headers: request.headers, url: request.url ?? "" });
    response.writeHead(state.answer.status ?? OK, state.answer.headers);

    if (state.answer.isCutOff) {
      response.write(state.answer.body, () => response.destroy());
    } else {
      response.end(state.answer.body);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("The server has no port.");
  }

  const stop = async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  };

  return { server: Object.assign(state, { host: `http://127.0.0.1:${address.port}` }), stop };
};

export const itWithCatalogServer = it.extend<{ server: CatalogServer }>({
  server: async ({ onTestFinished }, use) => {
    const { server, stop } = await startCatalogServer();
    onTestFinished(stop);

    await use(server);
  }
});
