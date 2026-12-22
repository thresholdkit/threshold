import { nook } from "@thresholdkit/utilities";

import type { EngineStorage } from "../runtime/storagePort";

import { type Authorized, type Engine, type RunResult, engineErrorCodes } from "../runtime/engine";
import {
  type CommandHandler,
  type CommandHandlers,
  type CommandResult,
  type RunCommand,
  commandTransactions
} from "../runtime/engineCommand";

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
const handlerFor = <Command extends RunCommand>(handlers: CommandHandlers, command: Command): CommandHandler<Command> =>
  handlers[command.type] as unknown as CommandHandler<Command>;

export const createDispatcher = <TenantRef>({
  storage,
  handlers,
  isIssued
}: {
  storage: EngineStorage<TenantRef>;
  handlers: CommandHandlers;
  isIssued: (call: object) => boolean;
}): Pick<Engine<TenantRef>, "run"> => {
  const invoke = async <Command extends RunCommand>({
    call,
    tx
  }: {
    call: Authorized<Command, TenantRef>;
    tx: Parameters<CommandHandler<Command>>[0]["tx"];
  }): Promise<CommandResult<Command>> => {
    const { actor, command, requestId } = call;
    const result = await handlerFor(handlers, command)({ actor, command, requestId, tx });

    if (!result.ok) {
      throw new CommandFailedError(result);
    }

    return result;
  };

  const run = async <Command extends RunCommand>(call: Authorized<Command, TenantRef>): Promise<RunResult<Command>> => {
    if (!isIssued(call)) {
      return nook({ code: engineErrorCodes.unauthorizedCall });
    }

    const { accessMode, isolation } = commandTransactions[call.command.type];

    try {
      return await storage.tenantScoped({
        accessMode,
        isolation,
        tenant: call.tenant,
        work: (tx) => invoke({ call, tx })
      });
    } catch (error) {
      // Return the expected failure only after the rollback resolves; rollback errors escape.
      if (error instanceof CommandFailedError) {
        return error.result as CommandResult<Command>;
      }

      throw error;
    }
  };

  return { run };
};
