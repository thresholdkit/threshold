import { sql } from "kysely";

// Kysely's schema builder has no CREATE DATABASE. The name is generated internally and rendered as an identifier.
export const createDatabase = ({ name }: { name: string }) => sql`create database ${sql.id(name)}`;
