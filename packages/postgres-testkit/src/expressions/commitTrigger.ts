import { sql } from "kysely";

// Kysely has no builders for functions and triggers. The names come from the test itself, and a function body is a
// literal, where PostgreSQL takes no bound parameter.
export const createWaitingFunction = ({ lockKey, name }: { lockKey: number; name: string }) =>
  sql`create function ${sql.id("public", name)}() returns trigger language plpgsql as
    'begin perform pg_advisory_xact_lock(${sql.lit(lockKey)}); return null; end'`;

export const createRefusingFunction = ({ name }: { name: string }) =>
  sql`create function ${sql.id("public", name)}() returns trigger language plpgsql as
    'begin raise exception ''refused by the test''; end'`;

// Deferred, so that it runs when the transaction that inserted commits.
export const createDeferredInsertTrigger = ({ name, schema, table }: { name: string; schema: string; table: string }) =>
  sql`create constraint trigger ${sql.id(name)} after insert on ${sql.id(schema, table)}
    deferrable initially deferred for each row execute function ${sql.id("public", name)}()`;

export const dropTrigger = ({ name, schema, table }: { name: string; schema: string; table: string }) =>
  sql`drop trigger ${sql.id(name)} on ${sql.id(schema, table)}`;
