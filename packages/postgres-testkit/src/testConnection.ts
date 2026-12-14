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

export const readTestConnection = (): TestConnection => {
  const { [HOST_KEY]: host, [PASSWORD_KEY]: password, [PORT_KEY]: port, [USER_KEY]: user } = process.env;

  if (host === undefined || password === undefined || port === undefined || user === undefined) {
    throw new Error(
      `The integration database is not configured: set ${HOST_KEY}, ${PORT_KEY}, ${USER_KEY} and ${PASSWORD_KEY}, then run these tests with \`vp run test:integration\``
    );
  }

  return { host, password, port: Number(port), user };
};
