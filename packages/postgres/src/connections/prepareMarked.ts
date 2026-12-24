import { createHash } from "node:crypto";
import { DatabaseError, type PoolClient } from "pg";

import { PREPARE_MARK } from "./prepareMark";

// A statement that Postgres refused under its name, and the SQL text without its parameter values.
export type PrepareFallback = { error: DatabaseError; text: string };
export type PrepareFallbackHook = (fallback: PrepareFallback) => Promise<void> | void;

const NAME_PREFIX = "th_";
// With the prefix, well under the 63 bytes after which Postgres cuts a name.
const NAME_HASH_LENGTH = 32;

// Changed result columns, a statement that the session does not have, and a name that it already has. Postgres raises
// all three before it runs anything, so sending the statement again cannot write twice.
const NAME_REFUSALS: ReadonlySet<string> = new Set([
  "0A000:RevalidateCachedQuery",
  "26000:FetchPreparedStatement",
  "42P05:StorePreparedStatement"
]);
// pg's transaction status of a session that is in no transaction block.
const NO_TRANSACTION_STATUS = "I";

// The name comes from the text alone, so a pooler that moves a client to another server session can only meet the same
// statement under it, and pg never sees one name with two texts.
const statementName = (text: string) =>
  `${NAME_PREFIX}${createHash("sha256").update(text).digest("hex").slice(0, NAME_HASH_LENGTH)}`;

// A function that the statement calls can raise the same code and routine for a statement of its own, after it has done
// work. Such an error carries the function as its context, in `where`, and a refusal of the statement itself has none.
const isNameRefusal = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && error.where === undefined && NAME_REFUSALS.has(`${error.code}:${error.routine}`);

export const createStatementPreparer = ({ onFallback }: { onFallback?: PrepareFallbackHook }) => {
  // Shared by the pool's clients. Only marked texts get in, and those are fixed, so it cannot outgrow the marked queries.
  const unnamed = new Set<string>();

  // Also turns a throw or a rejection of the hook into a rejection that is dropped: it must not fail the query.
  const report = async (fallback: PrepareFallback) => {
    await onFallback?.(fallback);
  };

  return (client: PoolClient) => {
    const query = client.query.bind(client);
    const send = async (...args: unknown[]): Promise<unknown> => Reflect.apply(query, client, args);

    const sendNamed = async ({ text, values }: { text: string; values?: unknown[] }) => {
      try {
        return await send({ name: statementName(text), text, values });
      } catch (error) {
        if (!isNameRefusal(error)) {
          throw error;
        }

        unnamed.add(text);
        report({ error, text }).catch(() => undefined);

        // Inside a transaction the refusal has aborted it. A second try would fail, or, when a `commit` is already queued,
        // run after the rollback and hide that the transaction's writes are lost. The status may still be the one from
        // before this statement, which tells the same: whether it was sent inside a transaction.
        if (client.getTransactionStatus() !== NO_TRANSACTION_STATUS) {
          throw error;
        }

        return send(text, values);
      }
    };

    // Callbacks, config objects and submittables such as cursors go to pg as they came, and so does `pool.query`, which
    // calls with a callback.
    Object.assign(client, {
      query: (...args: unknown[]) => {
        const [text, values] = args;

        return args.length <= 2 &&
          typeof text === "string" &&
          (values === undefined || Array.isArray(values)) &&
          text.includes(PREPARE_MARK) &&
          !unnamed.has(text)
          ? sendNamed({ text, values })
          : Reflect.apply(query, client, args);
      }
    });
  };
};
