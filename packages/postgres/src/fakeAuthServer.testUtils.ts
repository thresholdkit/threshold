import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { createServer, type Server, type Socket } from "node:net";

const PASSWORD_MESSAGE_TYPE = "p";
const AUTH_MESSAGE_TYPE = "R";
const ERROR_MESSAGE_TYPE = "E";
const TYPE_BYTES = 1;
const LENGTH_BYTES = 4;
const HEADER_BYTES = TYPE_BYTES + LENGTH_BYTES;
const STARTUP_LENGTH_BYTES = 4;
const AUTH_CLEARTEXT_CODE = 3;
const AUTH_CODE_BYTES = 4;
const AUTH_REQUEST_LENGTH = LENGTH_BYTES + AUTH_CODE_BYTES;
const INVALID_PASSWORD_CODE = "28P01";
const AUTH_OK_CODE = 0;
const READY_MESSAGE_TYPE = "Z";
const READY_LENGTH = 5;
const IDLE_STATUS = "I";

const buildLoginAccepted = () => {
  const authOk = Buffer.alloc(HEADER_BYTES + AUTH_CODE_BYTES);
  authOk.write(AUTH_MESSAGE_TYPE, 0);
  authOk.writeInt32BE(AUTH_REQUEST_LENGTH, TYPE_BYTES);
  authOk.writeInt32BE(AUTH_OK_CODE, HEADER_BYTES);
  const ready = Buffer.alloc(TYPE_BYTES + READY_LENGTH);
  ready.write(READY_MESSAGE_TYPE, 0);
  ready.writeInt32BE(READY_LENGTH, TYPE_BYTES);
  ready.write(IDLE_STATUS, HEADER_BYTES);

  return Buffer.concat([authOk, ready]);
};

const buildCleartextRequest = () => {
  const message = Buffer.alloc(TYPE_BYTES + AUTH_REQUEST_LENGTH);
  message.write(AUTH_MESSAGE_TYPE, 0);
  message.writeInt32BE(AUTH_REQUEST_LENGTH, TYPE_BYTES);
  message.writeInt32BE(AUTH_CLEARTEXT_CODE, HEADER_BYTES);

  return message;
};

const buildFatalError = () => {
  const fields = Buffer.from(`SFATAL\0C${INVALID_PASSWORD_CODE}\0Mpassword authentication failed\0\0`);
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(ERROR_MESSAGE_TYPE, 0);
  header.writeInt32BE(LENGTH_BYTES + fields.length, TYPE_BYTES);

  return Buffer.concat([header, fields]);
};

const readPassword = ({ message }: { message: Buffer }): Nullable<string> => {
  if (message.length < HEADER_BYTES || message.toString("utf8", 0, TYPE_BYTES) !== PASSWORD_MESSAGE_TYPE) {
    return null;
  }

  return message.toString("utf8", HEADER_BYTES, message.length - 1);
};

export type FakeAuthServer = {
  close: () => Promise<void>;
  passwords: string[];
  port: number;
};

// Speaks only enough of the Postgres protocol to ask for a cleartext password and record it. It refuses the login
// with 28P01, or accepts it (AuthenticationOk, ReadyForQuery) when acceptLogins is set.
export const startFakeAuthServer = async ({
  acceptLogins = false
}: { acceptLogins?: boolean } = {}): Promise<FakeAuthServer> => {
  const passwords: string[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    let startupDone = false;

    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));

    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      if (!startupDone) {
        startupDone = chunk.length >= STARTUP_LENGTH_BYTES;
        socket.write(buildCleartextRequest());

        return;
      }

      const password = readPassword({ message: Buffer.from(chunk) });

      if (password !== null) {
        passwords.push(password);

        if (acceptLogins) {
          socket.write(buildLoginAccepted());
        } else {
          socket.end(buildFatalError());
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("The fake auth server has no TCP address");
  }

  return {
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        sockets.forEach((socket) => socket.destroy());
      }),
    passwords,
    port: address.port
  };
};
