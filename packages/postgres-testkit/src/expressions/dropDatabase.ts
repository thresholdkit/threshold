import { sql } from "kysely";

// Kysely's schema builder has no DROP DATABASE. `with (force)` ends sessions still connected to the database.
export const dropDatabase = ({ name }: { name: string }) => sql`drop database ${sql.id(name)} with (force)`;
