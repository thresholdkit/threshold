import type { Nullable } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { jsonBuildObject } from "kysely/helpers/postgres";
import { isDeepStrictEqual } from "node:util";

import type { MaintenanceDb } from "../connections/pools";

import { anyOf } from "../expressions/anyOf";
import { jsonObjectAgg } from "../expressions/jsonObjectAgg";
import { type PrintedColumns, namedPolicyName, printedNamedRowPolicy } from "./expressions/namedRowPolicy";
import { type NamedRows, namedTypes, type policyCommands } from "./namedRowPolicy";

const ORDINARY_TABLE = "r";
// Ordinary, partitioned and foreign tables, views and materialized views. Only the first can be protected.
const RELATION_KINDS = [ORDINARY_TABLE, "p", "f", "v", "m"];

const PERMISSIVE = "PERMISSIVE";
const EVERY_ROLE = "{public}";

// Postgres prints a policy after these settings of the session, so the check reads with its own. The functions that
// change them are qualified, because the session's search_path may hide them.
const PRINTING_SETTINGS = { quote_all_identifiers: "off", search_path: "pg_catalog" };

const printedCommands: Readonly<Record<keyof typeof policyCommands, string>> = { all: "ALL", select: "SELECT" };

type Catalog = {
  "pg_catalog.pg_attribute": { attname: string; attrelid: number; atttypid: number };
  "pg_catalog.pg_class": {
    oid: number;
    relkind: string;
    relname: string;
    relnamespace: number;
    relrowsecurity: boolean;
  };
  "pg_catalog.pg_namespace": { nspname: string; oid: number };
  "pg_catalog.pg_policies": {
    cmd: string;
    permissive: string;
    policyname: string;
    qual: Nullable<string>;
    roles: string[];
    schemaname: string;
    tablename: string;
    with_check: Nullable<string>;
  };
};

const catalogOf = (db: Kysely<unknown>) => db.$extendTables<Catalog>();

const readRelations = ({ db, schema }: { db: MaintenanceDb; schema: string }) =>
  catalogOf(db)
    .selectFrom("pg_catalog.pg_class as c")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "c.relnamespace")
    .select(["c.relkind as kind", "c.relname as table", "c.relrowsecurity as enabled"])
    .where("n.nspname", "=", schema)
    .where("c.relkind", "=", anyOf(RELATION_KINDS))
    .execute();

const readPolicies = ({ db, schema }: { db: MaintenanceDb; schema: string }) =>
  catalogOf(db)
    .selectFrom("pg_catalog.pg_policies")
    .select((eb) => [
      "cmd",
      "permissive",
      "policyname as name",
      "qual",
      // A `name[]`, which not every pool reads as text.
      eb.cast<string>("roles", "text").as("roles"),
      "tablename as table",
      "with_check as withCheck"
    ])
    .where("schemaname", "=", schema)
    .execute();

const columnsOf = ({ tables }: NamedRows) =>
  Object.values(tables)
    .flat()
    .flatMap((policy) => [policy, ...policy.writesAlsoMatch])
    .map((condition) => (condition.type === namedTypes.flag ? condition.whereNull : condition.column))
    .filter((column) => column !== null);

// Each table's columns as Postgres prints them. Asked of the database, because which words are keywords differs between
// versions of Postgres.
const readColumns = async ({ db, namedRows }: { db: MaintenanceDb; namedRows: NamedRows }) => {
  const tables = await catalogOf(db)
    .selectFrom("pg_catalog.pg_attribute as a")
    .innerJoin("pg_catalog.pg_class as c", "c.oid", "a.attrelid")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "c.relnamespace")
    .select((eb) => {
      const noTypeModifier = eb.val(null);
      const type = eb.fn<string>("pg_catalog.format_type", ["a.atttypid", noTypeModifier]);
      const column = jsonBuildObject({
        isText: eb(type, "=", "text"),
        name: eb.fn<string>("quote_ident", ["a.attname"])
      });

      return ["c.relname as table", jsonObjectAgg({ key: eb.ref("a.attname"), value: column }).as("columns")];
    })
    .where("n.nspname", "=", namedRows.schema)
    .where("a.attname", "=", anyOf(columnsOf(namedRows)))
    .groupBy("c.relname")
    .execute();

  return new Map(tables.map(({ columns, table }) => [table, new Map(Object.entries(columns))]));
};

const expectedPolicies = ({
  columns,
  schema,
  tables,
  table
}: NamedRows & { columns: PrintedColumns; table: string }) => {
  // Own keys only: a table called `constructor` must not find what every object inherits.
  const policies = Object.hasOwn(tables, table) ? tables[table] : undefined;

  return policies?.map((policy) => ({
    cmd: printedCommands[policy.command],
    name: namedPolicyName(policy),
    permissive: PERMISSIVE,
    roles: EVERY_ROLE,
    table,
    ...printedNamedRowPolicy({ columns, policy, schema })
  }));
};

const byName = <Policy extends { name: string }>(policies: ReadonlyArray<Policy>) =>
  policies.toSorted((left, right) => left.name.localeCompare(right.name));

const setForTransaction = ({ db, settings }: { db: MaintenanceDb; settings: Readonly<Record<string, string>> }) =>
  db
    .selectNoFrom((eb) =>
      Object.entries(settings).map(([name, value]) =>
        eb.fn<string>("pg_catalog.set_config", [eb.val(name), eb.val(value), eb.val(true)]).as(name)
      )
    )
    .execute();

// Runs `read` under the printing settings, in a transaction of its own or in the one that `db` already is, which gets
// its settings back.
const withPrintingSettings = async <Result>({
  db,
  read
}: {
  db: MaintenanceDb;
  read: (tx: MaintenanceDb) => Promise<Result>;
}): Promise<Result> => {
  const setAndRead = async (tx: MaintenanceDb) => {
    const before = await tx
      .selectNoFrom((eb) =>
        Object.keys(PRINTING_SETTINGS).map((name) =>
          eb.fn<string>("pg_catalog.current_setting", [eb.val(name)]).as(name)
        )
      )
      .executeTakeFirstOrThrow();

    await setForTransaction({ db: tx, settings: PRINTING_SETTINGS });
    const result = await read(tx);

    await setForTransaction({ db: tx, settings: before });

    return result;
  };

  return db.isTransaction ? setAndRead(db) : db.transaction().execute(setAndRead);
};

const readCatalog = async ({ db, namedRows }: { db: MaintenanceDb; namedRows: NamedRows }) => {
  const relations = await readRelations({ db, schema: namedRows.schema });
  const policies = await readPolicies({ db, schema: namedRows.schema });

  return { columns: await readColumns({ db, namedRows }), policies, relations };
};

// Whether every table of the schema is listed, exists, has row level security on and has its listed policies and no
// others: one more permissive policy opens a table as surely as a missing one. It changes nothing.
export const matchesNamedRows = async ({ db, namedRows }: { db: MaintenanceDb; namedRows: NamedRows }) => {
  const { tables } = namedRows;
  const { columns, policies, relations } = await withPrintingSettings({
    db,
    read: (tx) => readCatalog({ db: tx, namedRows })
  });
  const allListedExist = Object.keys(tables).every((table) => relations.some((relation) => relation.table === table));

  return (
    allListedExist &&
    relations.every(({ enabled, kind, table }) => {
      const expected = expectedPolicies({ ...namedRows, columns: columns.get(table) ?? new Map(), table });

      return (
        kind === ORDINARY_TABLE &&
        enabled &&
        expected !== undefined &&
        isDeepStrictEqual(byName(policies.filter((policy) => policy.table === table)), byName(expected))
      );
    })
  );
};
