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
const ABORTED_TRANSACTION_CODE = "25P02";

// The name comes from the text alone, so a pooler that moves a client to another server session can only meet the same
// statement under it, and pg never sees one name with two texts.
const statementName = (text: string) =>
  `${NAME_PREFIX}${createHash("sha256").update(text).digest("hex").slice(0, NAME_HASH_LENGTH)}`;

const isNameRefusal = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && NAME_REFUSALS.has(`${error.code}:${error.routine}`);

const isAbortedTransaction = (error: unknown) =>
  error instanceof DatabaseError && error.code === ABORTED_TRANSACTION_CODE;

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

        try {
          return await send(text, values);
        } catch (retryError) {
          // In a transaction the refusal has already aborted it, so the retry only says that. The first error says why.
          throw isAbortedTransaction(retryError) ? error : retryError;
        }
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
