import { PostgreSqlContainer } from "@testcontainers/postgresql";

// 15 is the oldest PostgreSQL major the testkit supports.
const POSTGRES_IMAGE = "postgres:15-alpine";
const POSTGRES_DATABASE = "postgres";
const POSTGRES_USER = "threshold";
const POSTGRES_PASSWORD = "threshold";
// The server is thrown away, so durability buys nothing, and dropping each test's database is far slower with it.
const POSTGRES_COMMAND = ["postgres", "-c", "fsync=off"];

const ENV_PREFIX = "INTEGRATION_POSTGRES_";
const HOST_KEY = `${ENV_PREFIX}HOST`;
const PORT_KEY = `${ENV_PREFIX}PORT`;
const USER_KEY = `${ENV_PREFIX}USER`;
const PASSWORD_KEY = `${ENV_PREFIX}PASSWORD`;

type StopPostgres = () => Promise<void>;

const noop: StopPostgres = async () => {};

// An existing server (HOST already set) wins, so a run never starts a container it would not use.
const startIntegrationPostgres = async (): Promise<StopPostgres> => {
  if (process.env[HOST_KEY]) {
    return noop;
  }

  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase(POSTGRES_DATABASE)
    .withUsername(POSTGRES_USER)
    .withPassword(POSTGRES_PASSWORD)
    .withCommand(POSTGRES_COMMAND)
    .start();

  process.env[HOST_KEY] = container.getHost();
  process.env[PORT_KEY] = String(container.getPort());
  process.env[USER_KEY] = container.getUsername();
  process.env[PASSWORD_KEY] = container.getPassword();

  return async () => {
    await container.stop();
  };
};

// Vitest globalSetup: the returned function is the teardown.
export default startIntegrationPostgres;
