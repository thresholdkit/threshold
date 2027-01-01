import { anyOf, type ComponentDescriptor, LEDGER_SCHEMA, type MaintenanceDb } from "@thresholdkit/postgres";

import { sessionUser } from "./expressions/sessionUser";
import { type LoginFinding, loginFindings } from "./loginFindings";
import { readSetRolePrivilege } from "./readSetRolePrivilege";

// What PostgreSQL's own catalog says about logins and tables.
type Catalog = {
  pg_class: { relkind: string; relnamespace: number; relowner: number };
  pg_namespace: { nspname: string; oid: number };
  pg_roles: { oid: number; rolbypassrls: boolean; rolname: string; rolsuper: boolean };
};

// Tables and partitioned tables, the two that row level security is set on.
const TABLE_KINDS = ["r", "p"];

// Why row level security does not hold the login of `db`, and nothing when it does. A superuser is named as that only:
// PostgreSQL gives it every role, so the rest would be true of it too.
export const checkRuntimeLogin = async ({
  db,
  tracks
}: {
  db: MaintenanceDb;
  tracks: readonly Pick<ComponentDescriptor, "schema">[];
}): Promise<readonly LoginFinding[]> => {
  const catalog = db.withTables<Catalog>();
  const login = await catalog
    .selectFrom("pg_roles")
    .select(["rolbypassrls as bypassesRls", "rolsuper as isSuperuser"])
    .where("rolname", "=", (eb) => sessionUser(eb))
    .executeTakeFirstOrThrow();

  if (login.isSuperuser) {
    return [loginFindings.superuser];
  }

  const setRole = await readSetRolePrivilege(db);
  const schemas = [...tracks.map(({ schema }) => schema), LEDGER_SCHEMA];
  const reached = await catalog
    .selectNoFrom((eb) => {
      // The roles that the login may switch to, itself among them.
      const settable = eb
        .selectFrom("pg_roles")
        .where((role) => role.fn<boolean>("pg_has_role", [sessionUser(role), "pg_roles.oid", role.val(setRole)]));
      // Role attributes are not inherited, so only switching to another role gives them.
      const others = settable.select("pg_roles.rolname").where("pg_roles.rolname", "!=", sessionUser(eb));

      return [
        // Postgres answers with a boolean; Kysely also allows for dialects that answer with a number.
        eb
          .exists(others.where("pg_roles.rolsuper", "=", true))
          .$castTo<boolean>()
          .as("superuserRole"),
        eb
          .exists(others.where("pg_roles.rolsuper", "=", false).where("pg_roles.rolbypassrls", "=", true))
          .$castTo<boolean>()
          .as("bypassingRole"),
        // One of those roles has the owner's rights without a further switch. A superuser has every role's, and is
        // named for itself.
        eb
          .exists(
            settable
              .where("pg_roles.rolsuper", "=", false)
              .innerJoin("pg_class", (join) =>
                join.on((on) => on.fn<boolean>("pg_has_role", ["pg_roles.oid", "pg_class.relowner", on.val("usage")]))
              )
              .innerJoin("pg_namespace", "pg_namespace.oid", "pg_class.relnamespace")
              .select("pg_class.relowner")
              .where("pg_namespace.nspname", "=", anyOf(schemas))
              .where("pg_class.relkind", "in", TABLE_KINDS)
          )
          .$castTo<boolean>()
          .as("ownedTable")
      ];
    })
    .executeTakeFirstOrThrow();

  return [
    ...(login.bypassesRls ? [loginFindings.bypassesRls] : []),
    ...(reached.ownedTable ? [loginFindings.ownsTables] : []),
    ...(reached.superuserRole ? [loginFindings.canBecomeSuperuser] : []),
    ...(reached.bypassingRole ? [loginFindings.canBypassRls] : [])
  ];
};
