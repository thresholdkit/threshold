const MIN_PORT = 1;
const MAX_PORT = 65_535;

export const ADMIN_DATABASE = "postgres";

const ENV_PREFIX = "INTEGRATION_POSTGRES_";
const HOST_KEY = `${ENV_PREFIX}HOST`;
const PASSWORD_KEY = `${ENV_PREFIX}PASSWORD`;
const PORT_KEY = `${ENV_PREFIX}PORT`;
const USER_KEY = `${ENV_PREFIX}USER`;

export type TestConnection = {
  host: string;
  password: string;
  port: number;
  user: string;
};

const isPort = (value: number) => Number.isInteger(value) && value >= MIN_PORT && value <= MAX_PORT;

export const readTestConnection = (): TestConnection => {
  const { [HOST_KEY]: host, [PASSWORD_KEY]: password, [PORT_KEY]: port, [USER_KEY]: user } = process.env;

  const portNumber = port === undefined || port.trim() === "" ? Number.NaN : Number(port);

  if (host === undefined || password === undefined || user === undefined || !isPort(portNumber)) {
    throw new Error(
      `The integration database is not configured: set ${HOST_KEY}, ${PORT_KEY}, ${USER_KEY} and ${PASSWORD_KEY}, then run these tests with \`vp run test:integration\``
    );
  }

  return { host, password, port: portNumber, user };
};
