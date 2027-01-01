import type { FailureOutput, SuccessOutput } from "@thresholdkit/utilities";
import type { Transaction, TransactionBuilder } from "kysely";

// Commits only a success. A failure that work returns is returned once its transaction has rolled back.
export const commitWhenOk = async <Database, Output extends SuccessOutput | FailureOutput>({
  builder,
  work
}: {
  builder: TransactionBuilder<Database>;
  work: (tx: Transaction<Database>) => Promise<Output>;
}): Promise<Output> => {
  // Kysely rolls back only on a throw.
  const rollback = new Error("The work returned a failure.");
  const failures: Output[] = [];

  try {
    return await builder.execute(async (tx) => {
      const output = await work(tx);

      if (!output.ok) {
        failures.push(output);
        throw rollback;
      }

      return output;
    });
  } catch (error) {
    const [failure] = failures;

    // Another error means that the rollback failed, so the failure must not be reported as rolled back.
    if (error === rollback && failure !== undefined) {
      return failure;
    }

    throw error;
  }
};
