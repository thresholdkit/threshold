import { type ExpressionBuilder } from "kysely";

// The login of the connection, whatever role it has switched to. Only with its schema is it read as a function.
export const sessionUser = <Db, Table extends keyof Db>(eb: ExpressionBuilder<Db, Table>) =>
  eb.fn<string>("pg_catalog.session_user", []);
