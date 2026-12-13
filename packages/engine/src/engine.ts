import type { ApplyMessage } from "@thresholdkit/migration-protocol/migration/apply";
import type { FailureOutput } from "@thresholdkit/shared-utilities/types";

import type { ApplyCommand, CommandResult, EngineCommand, RunCommand } from "./engineCommand";

export type Authorized<C extends EngineCommand, Ref> = Readonly<{
  requestId: string;
  actor: string;
  command: C;
  tenant: Ref;
}>;

export const engineErrorCodes = {
  unauthorizedCall: "unauthorized_call"
} as const;

export type UnauthorizedCall = FailureOutput<{ code: typeof engineErrorCodes.unauthorizedCall }>;

export type RunResult<C extends RunCommand> = CommandResult<C> | UnauthorizedCall;

// The gateway implements this guard. A false result makes apply emit an unauthorized error line.
export type ApplyGuard = { recheck: () => Promise<boolean> };

export type Engine<Ref> = {
  run: <C extends RunCommand>(call: Authorized<C, Ref>) => Promise<RunResult<C>>;
  apply: (a: {
    call: Authorized<ApplyCommand, Ref>;
    guard: ApplyGuard;
    signal: AbortSignal;
  }) => AsyncIterable<ApplyMessage>;
};
