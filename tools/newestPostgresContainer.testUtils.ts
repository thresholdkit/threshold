import { startPostgres } from "./postgresContainer.testUtils";

// The newest PostgreSQL major, for the tests of what differs from the oldest. They find it under these variables.
const NEWEST_IMAGE = "postgres:18-alpine";

export default async function startNewestPostgres(): Promise<() => Promise<void>> {
  const container = await startPostgres(NEWEST_IMAGE);

  process.env.INTEGRATION_POSTGRES_NEWEST_HOST = container.getHost();
  process.env.INTEGRATION_POSTGRES_NEWEST_PORT = String(container.getPort());
  process.env.INTEGRATION_POSTGRES_NEWEST_USER = container.getUsername();
  process.env.INTEGRATION_POSTGRES_NEWEST_PASSWORD = container.getPassword();

  return async () => {
    await container.stop();
  };
}
