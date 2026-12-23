import { PostgreSqlContainer } from "@testcontainers/postgresql";

// 15 is the oldest PostgreSQL major the testkit supports.
const POSTGRES_IMAGE = "postgres:15-alpine";
const HOST_KEY = "INTEGRATION_POSTGRES_HOST";
const PORT_KEY = "INTEGRATION_POSTGRES_PORT";
const USER_KEY = "INTEGRATION_POSTGRES_USER";
const PASSWORD_KEY = "INTEGRATION_POSTGRES_PASSWORD";

// Runs once before the integration tests and returns the teardown that stops the container.
export default async function startIntegrationPostgres(): Promise<() => Promise<void>> {
  // The image's default login is a superuser, which the tests need to create databases and roles.
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    // The server is thrown away, so durability buys nothing and dropping each test database is far slower with it.
    .withCommand(["postgres", "-c", "fsync=off"])
    .start();

  process.env[HOST_KEY] = container.getHost();
  process.env[PORT_KEY] = String(container.getPort());
  process.env[USER_KEY] = container.getUsername();
  process.env[PASSWORD_KEY] = container.getPassword();

  return async () => {
    await container.stop();
  };
}
