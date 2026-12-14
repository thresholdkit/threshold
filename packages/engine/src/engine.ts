import type { ApplyMessage } from "@thresholdkit/migration-protocol/apply";
import type { FailureOutput } from "@thresholdkit/shared-utilities/types";

import type { ApplyCommand, CommandResult, EngineCommand, RunCommand } from "./engineCommand";

export type Authorized<Command extends EngineCommand, TenantRef> = Readonly<{
  requestId: string;
  actor: string;
  command: Command;
  tenant: TenantRef;
}>;

export const engineErrorCodes = {
  unauthorizedCall: "unauthorized_call"
} as const;

export type UnauthorizedCall = FailureOutput<{ code: typeof engineErrorCodes.unauthorizedCall }>;

export type RunResult<Command extends RunCommand> = CommandResult<Command> | UnauthorizedCall;

// A false result makes apply emit an unauthorized error line.
export type ApplyGuard = { recheck: () => Promise<boolean> };

export type Engine<TenantRef> = {
  run: <Command extends RunCommand>(call: Authorized<Command, TenantRef>) => Promise<RunResult<Command>>;
  apply: (a: {
    call: Authorized<ApplyCommand, TenantRef>;
    guard: ApplyGuard;
    signal: AbortSignal;
  }) => AsyncIterable<ApplyMessage>;
};
