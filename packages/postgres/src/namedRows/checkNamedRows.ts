import type { Nullable } from "@thresholdkit/utilities";
import type { Kysely } from "kysely";

import { isDeepStrictEqual } from "node:util";

import type { MaintenanceDb } from "../connections/pools";

import { anyOf } from "../expressions/anyOf";
import { namedPolicyName, printedNamedRowPolicy } from "./expressions/namedRowPolicy";
import { type policyCommands, type NamedRows } from "./namedRowPolicy";

const ORDINARY_TABLE = "r";
// Ordinary, partitioned and foreign tables, views and materialized views. Only the first can be protected.
const RELATION_KINDS = [ORDINARY_TABLE, "p", "f", "v", "m"];

const PERMISSIVE = "PERMISSIVE";
const EVERY_ROLE = "{public}";

const printedCommands: Readonly<Record<keyof typeof policyCommands, string>> = { all: "ALL", select: "SELECT" };

type Catalog = {
  "pg_catalog.pg_class": { relkind: string; relname: string; relnamespace: number; relrowsecurity: boolean };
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

const expectedPolicies = ({ schema, tables, table }: NamedRows & { table: string }) => {
  // Own keys only: a table called `constructor` must not find what every object inherits.
  const policies = Object.hasOwn(tables, table) ? tables[table] : undefined;

  return policies?.map((policy) => ({
    cmd: printedCommands[policy.command],
    name: namedPolicyName(policy),
    permissive: PERMISSIVE,
    roles: EVERY_ROLE,
    table,
    ...printedNamedRowPolicy({ policy, schema })
  }));
};

const byName = <Policy extends { name: string }>(policies: readonly Policy[]) =>
  policies.toSorted((left, right) => left.name.localeCompare(right.name));

// Whether every table of the schema is listed, exists, has row level security on and has its listed policies and no
// others: one more permissive policy opens a table as surely as a missing one. It changes nothing.
export const matchesNamedRows = async ({ db, namedRows }: { db: MaintenanceDb; namedRows: NamedRows }) => {
  const { schema, tables } = namedRows;
  const relations = await readRelations({ db, schema });
  const policies = await readPolicies({ db, schema });
  const allListedExist = Object.keys(tables).every((table) => relations.some((relation) => relation.table === table));

  return (
    allListedExist &&
    relations.every(({ enabled, kind, table }) => {
      const expected = expectedPolicies({ ...namedRows, table });

      return (
        kind === ORDINARY_TABLE &&
        enabled &&
        expected !== undefined &&
        isDeepStrictEqual(byName(policies.filter((policy) => policy.table === table)), byName(expected))
      );
    })
  );
};
