import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

import { setTimeout } from "node:timers/promises";

import { type ComponentTenancy, componentTenancies, defineComponentDescriptor } from "./componentDescriptor";

const POLL_MS = 20;

type Catalog = {
  "pg_catalog.pg_database": { datname: string; oid: number };
  "pg_catalog.pg_locks": { database: number; granted: boolean; locktype: string };
};

// A small track, whose schema has the track's name.
export const trackOf = ({
  migrations,
  name,
  tenancy = componentTenancies.instance
}: {
  migrations: Record<string, Migration>;
  name: string;
  tenancy?: ComponentTenancy;
}) =>
  defineComponentDescriptor({
    name,
    provider: { getMigrations: async () => migrations },
    schema: name,
    tenancy
  });

// Resolves once a session of this database waits for an advisory lock, as a second migrator does.
export const untilLockIsAwaited = async (db: Kysely<unknown>) => {
  const catalog = db.$extendTables<Catalog>();

  for (;;) {
    const waiting = await catalog
      .selectFrom("pg_catalog.pg_locks as l")
      .innerJoin("pg_catalog.pg_database as d", "d.oid", "l.database")
      .select("l.locktype")
      .where("l.locktype", "=", "advisory")
      .where("l.granted", "=", false)
      .where((eb) => eb("d.datname", "=", eb.fn<string>("current_database", [])))
      .executeTakeFirst();

    if (waiting !== undefined) {
      return;
    }

    await setTimeout(POLL_MS);
  }
};
