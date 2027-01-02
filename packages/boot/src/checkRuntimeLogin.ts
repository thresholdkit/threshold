import type { ReadonlyList } from "@thresholdkit/utilities";

import { anyOf, type ComponentDescriptor, LEDGER_SCHEMA, type MaintenanceDb } from "@thresholdkit/postgres";

import { sessionUser } from "./expressions/sessionUser";
import { type LoginFinding, loginFindings } from "./loginFindings";
import { readSetRolePrivilege } from "./readSetRolePrivilege";

// What PostgreSQL's own catalog says about logins and tables.
type Catalog = {
  pg_attribute: { attisdropped: boolean; attname: string; attnum: number; attrelid: number };
  pg_class: { oid: number; relkind: string; relname: string; relnamespace: number; relowner: number };
  pg_namespace: { nspname: string; oid: number };
  pg_roles: { oid: number; rolbypassrls: boolean; rolname: string; rolsuper: boolean };
};

// Tables and partitioned tables, the two that row level security is set on.
const TABLE_KINDS = ["r", "p"];

// What is wrong with the rights of the login of `db`, and nothing when row level security holds it and it may update no
// column that a track does not list. A superuser is named as that only: PostgreSQL gives it every role, so the rest would
// be true of it too.
export const checkRuntimeLogin = async ({
  db,
  isDatabaseAhead,
  tracks
}: {
  db: MaintenanceDb;
  // Whether the database is newer than the tracks.
  isDatabaseAhead: boolean;
  tracks: ReadonlyList<Pick<ComponentDescriptor, "schema" | "updatableColumns">>;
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
  // On a newer database the newer version decides what may be updated, and it may allow more than these tracks list.
  const limited = isDatabaseAhead
    ? []
    : tracks.flatMap(({ schema, updatableColumns = {} }) =>
        Object.entries(updatableColumns).map(([table, columns]) => ({ columns, schema, table }))
      );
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
          .as("ownedTable"),
        // The rights as they are in effect, whoever granted them: to the role, to one it inherits from or to `public`.
        eb
          .exists(
            settable
              .where("pg_roles.rolsuper", "=", false)
              .innerJoin("pg_namespace", (join) => join.onTrue())
              .innerJoin("pg_class", "pg_class.relnamespace", "pg_namespace.oid")
              .innerJoin("pg_attribute", "pg_attribute.attrelid", "pg_class.oid")
              .select("pg_attribute.attnum")
              // System columns are below one, and a dropped column keeps its place.
              .where("pg_attribute.attnum", ">", 0)
              .where("pg_attribute.attisdropped", "=", false)
              .where((column) =>
                column.or(
                  limited.map(({ columns, schema, table }) => {
                    const listed = anyOf(columns);

                    return column.and([
                      column("pg_namespace.nspname", "=", schema),
                      column("pg_class.relname", "=", table),
                      column.not(column("pg_attribute.attname", "=", listed))
                    ]);
                  })
                )
              )
              .where((column) =>
                column.fn<boolean>("has_column_privilege", [
                  "pg_roles.oid",
                  "pg_class.oid",
                  "pg_attribute.attnum",
                  column.val("update")
                ])
              )
          )
          .$castTo<boolean>()
          .as("unlistedUpdate")
      ];
    })
    .executeTakeFirstOrThrow();

  return [
    ...(login.bypassesRls ? [loginFindings.bypassesRls] : []),
    ...(reached.ownedTable ? [loginFindings.ownsTables] : []),
    ...(reached.superuserRole ? [loginFindings.canBecomeSuperuser] : []),
    ...(reached.bypassingRole ? [loginFindings.canBypassRls] : []),
    // An owner may update every column, and is named for that.
    ...(reached.unlistedUpdate && !reached.ownedTable ? [loginFindings.updatesUnlistedColumns] : [])
  ];
};
