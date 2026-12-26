// A way to the database that a test can take away or stall, between the server and PostgreSQL.
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";

export const startProxy = async ({ host, port }: { host: string; port: number }) => {
  const sockets = new Set<Socket>();
  // The connections that pass nothing on, and what waits to be sent on them.
  const stalledSockets = new Set<Socket>();
  const held: (() => void)[] = [];
  let lost = false;
  let stalled = false;
  let opened = 0;

  const forward = ({ from, to }: { from: Socket; to: Socket }) => {
    sockets.add(from);
    from.on("data", (data) => {
      const send = () => to.write(data);

      if (stalled || stalledSockets.has(from)) {
        held.push(send);
      } else {
        send();
      }
    });
    from.on("error", () => undefined);
    from.on("close", () => {
      sockets.delete(from);
      to.destroy();
    });
  };
  const drop = () => {
    for (const socket of sockets) {
      socket.destroy();
    }
  };

  const server = createServer((client) => {
    if (lost) {
      client.destroy();
      return;
    }

    opened += 1;
    const database = connect(port, host);
    forward({ from: client, to: database });
    forward({ from: database, to: client });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    // Whether something waits to be sent on.
    holding: () => held.length > 0,
    // Refuses new connections and drops those that are open.
    lose: () => {
      lost = true;
      drop();
    },
    // How many connections have been opened.
    opened: () => opened,
    port: (server.address() as AddressInfo).port,
    restore: () => {
      lost = false;
      stalled = false;
      stalledSockets.clear();

      for (const send of held.splice(0)) {
        send();
      }
    },
    // Stalls every connection, also those that are opened later.
    stall: () => {
      stalled = true;
    },
    // Stalls the connections that are open now. Later ones work.
    stallOpen: () => {
      for (const socket of sockets) {
        stalledSockets.add(socket);
      }
    },
    stop: async () => {
      drop();
      server.close();
      await once(server, "close");
    }
  };
};
