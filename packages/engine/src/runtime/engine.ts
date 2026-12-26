import type { ApplyMessage } from "@thresholdkit/migration-protocol";
import type { FailureOutput } from "@thresholdkit/utilities";

import type { ApplyCommand, CommandResult, EngineCommand, RunCommand } from "./engineCommand";

export type Authorized<Command extends EngineCommand, TenantRef> = Readonly<{
  requestId: string;
  actor: string;
  command: Command;
  tenant: TenantRef;
}>;

// Applies that one engine runs at the same time. A caller sizes its connection pool by it.
export const MAX_ACTIVE_APPLIES = 3;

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
    // Told of an unexpected error as soon as the apply has ended, also when nobody reads on. The messages still
    // end with it.
    onFailure?: (error: unknown) => void;
    signal: AbortSignal;
  }) => AsyncIterable<ApplyMessage>;
};
