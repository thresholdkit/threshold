import { nook } from "@thresholdkit/shared-utilities/output";

import type { EngineStorage } from "../storagePort";

import { type Authorized, type Engine, type RunResult, engineErrorCodes } from "../engine";
import {
  type CommandHandler,
  type CommandHandlers,
  type CommandResult,
  type RunCommand,
  commandTransactions
} from "../engineCommand";

// Not exported, so no handler or other code can forge a rollback.
class CommandFailedError extends Error {
  readonly result: unknown;

  constructor(result: unknown) {
    super("Command failed");
    this.name = "CommandFailedError";
    this.result = result;
  }
}

// The registry is keyed by command type, which the compiler cannot correlate with a generic command.
const handlerFor = <C extends RunCommand>(handlers: CommandHandlers, command: C): CommandHandler<C> =>
  handlers[command.type] as unknown as CommandHandler<C>;

export const createDispatcher = <Ref>({
  storage,
  handlers,
  isIssued
}: {
  storage: EngineStorage<Ref>;
  handlers: CommandHandlers;
  isIssued: (call: object) => boolean;
}): Pick<Engine<Ref>, "run"> => {
  const invoke = async <C extends RunCommand>({
    call,
    tx
  }: {
    call: Authorized<C, Ref>;
    tx: Parameters<CommandHandler<C>>[0]["tx"];
  }): Promise<CommandResult<C>> => {
    const { actor, command, requestId } = call;
    const result = await handlerFor(handlers, command)({ actor, command, requestId, tx });

    if (!result.ok) {
      throw new CommandFailedError(result);
    }

    return result;
  };

  const run = async <C extends RunCommand>(call: Authorized<C, Ref>): Promise<RunResult<C>> => {
    if (!isIssued(call)) {
      return nook({ code: engineErrorCodes.unauthorizedCall });
    }

    const { isolation, readOnly } = commandTransactions[call.command.type];

    try {
      return await storage.tenantScoped({
        isolation,
        readOnly,
        tenant: call.tenant,
        work: (tx) => invoke({ call, tx })
      });
    } catch (error) {
      // Return the expected failure only after the rollback resolves; rollback errors escape.
      if (error instanceof CommandFailedError) {
        return error.result as CommandResult<C>;
      }

      throw error;
    }
  };

  return { run };
};
