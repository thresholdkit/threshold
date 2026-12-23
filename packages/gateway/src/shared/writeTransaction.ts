import type { FailureOutput, SuccessOutput } from "@thresholdkit/utilities";
import type { Kysely, Transaction } from "kysely";

// READ COMMITTED, whatever the database's default is. A failure rolls back like a throw does, and is returned. Takes no
// locks itself.
export const writeTransaction = async <Output extends SuccessOutput | FailureOutput>({
  db,
  run
}: {
  db: Kysely<unknown>;
  run: (tx: Transaction<unknown>) => Promise<Output>;
}): Promise<Output> => {
  // Kysely rolls back only on a throw.
  const rollback = new Error("The write failed.");
  const failures: Output[] = [];

  try {
    return await db
      .transaction()
      .setIsolationLevel("read committed")
      .execute(async (tx) => {
        const output = await run(tx);

        if (!output.ok) {
          failures.push(output);
          throw rollback;
        }

        return output;
      });
  } catch (error) {
    const [failure] = failures;

    if (error === rollback && failure !== undefined) {
      return failure;
    }

    throw error;
  }
};
