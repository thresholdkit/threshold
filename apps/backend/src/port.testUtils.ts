import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";

// A port that nothing listens on once it is released.
export const takePort = async () => {
  const server = createServer();
  server.listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  return {
    port,
    release: async () => {
      server.close();
      await once(server, "close");
    }
  };
};
