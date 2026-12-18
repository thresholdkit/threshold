import { z } from "zod";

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

const connectionEnvSchema = z.object({
  [HOST_KEY]: z.string().min(1),
  [PASSWORD_KEY]: z.string(),
  [PORT_KEY]: z.coerce.number().pipe(z.int().min(MIN_PORT).max(MAX_PORT)),
  [USER_KEY]: z.string().min(1)
});

export const readTestConnection = (): TestConnection => {
  const parsed = connectionEnvSchema.safeParse(process.env);

  if (!parsed.success) {
    throw new Error(
      `The integration database is not configured: set ${HOST_KEY}, ${PORT_KEY}, ${USER_KEY} and ${PASSWORD_KEY}, then run these tests with \`vp run test:integration\``
    );
  }

  const { [HOST_KEY]: host, [PASSWORD_KEY]: password, [PORT_KEY]: port, [USER_KEY]: user } = parsed.data;

  return { host, password, port, user };
};
