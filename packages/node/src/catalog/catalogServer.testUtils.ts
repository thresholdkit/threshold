// A stand-in for the server, over a socket. `apps/backend` proves the same requests against a real one.
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { it } from "vite-plus/test";

const OK = 200;

type Answer = {
  body: string;
  headers?: Record<string, string>;
  // Closes the connection after the body, before the answer is complete.
  isCutOff?: boolean;
  // Closes the connection without an answer.
  isDropped?: boolean;
  status?: number;
};

export type CatalogServer = Readonly<{
  host: string;
  // What the server has received.
  requests: { body: string; headers: IncomingHttpHeaders; url: string }[];
}> & {
  answer: Answer;
  // The answers of one path each, over `answer`. Each request takes the next one, and the last one stays.
  routes: Record<string, Answer[]>;
};

export const catalogOf = (grants: object): Answer => ({ body: JSON.stringify({ grants, version: 1 }) });

export const startCatalogServer = async () => {
  const requests: CatalogServer["requests"] = [];
  const answer: Answer = catalogOf({});
  const routes: CatalogServer["routes"] = {};
  const state = { answer, requests, routes };
  const take = (url: string) => {
    const queue = state.routes[url] ?? [];

    return (queue.length > 1 ? queue.shift() : queue[0]) ?? state.answer;
  };
  const server = createServer(async (request, response) => {
    const chunks = await Array.fromAsync(request);
    const url = request.url ?? "";
    state.requests.push({ body: Buffer.concat(chunks).toString(), headers: request.headers, url });
    const { body, headers, isCutOff, isDropped, status = OK } = take(url);

    if (isDropped) {
      request.socket.destroy();
      return;
    }

    response.writeHead(status, headers);

    if (isCutOff) {
      response.write(body, () => response.destroy());
    } else {
      response.end(body);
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
