import type { MaintenanceDb } from "@thresholdkit/postgres";

// What PostgreSQL's own catalog says about logins.
type Catalog = {
  pg_roles: { rolname: string };
};

export const loginExists = async ({ db, login }: { db: MaintenanceDb; login: string }) => {
  const { found } = await db
    .withTables<Catalog>()
    .selectNoFrom((eb) =>
      eb
        .exists(eb.selectFrom("pg_roles").select("rolname").where("rolname", "=", login))
        // Postgres answers with a boolean; Kysely also allows for dialects that answer with a number.
        .$castTo<boolean>()
        .as("found")
    )
    .executeTakeFirstOrThrow();

  return found;
};
