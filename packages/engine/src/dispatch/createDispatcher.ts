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
  const invoke = <Command extends RunCommand>({
    call,
    tx
  }: {
    call: Authorized<Command, TenantRef>;
    tx: Parameters<CommandHandler<Command>>[0]["tx"];
  }): Promise<CommandResult<Command>> => {
    const { actor, command, requestId } = call;

    return handlerFor(handlers, command)({ actor, command, requestId, tx });
  };

  const run = async <Command extends RunCommand>(call: Authorized<Command, TenantRef>): Promise<RunResult<Command>> => {
    if (!isIssued(call)) {
      return nook({ code: engineErrorCodes.unauthorizedCall });
    }

    const { accessMode, isolation } = commandTransactions[call.command.type];

    return storage.tenantScoped({
      accessMode,
      isolation,
      tenant: call.tenant,
      work: (tx) => invoke({ call, tx })
    });
  };

  return { run };
};
