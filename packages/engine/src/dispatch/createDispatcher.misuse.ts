import { type Authorized, engineErrorCodes } from "../runtime/engine";
import { type ApplyCommand, type CommandHandlers, type ReadCommand } from "../runtime/engineCommand";
import { createDispatcher } from "./createDispatcher";

type TenantRef = { scopeId: string };

declare const dispatcher: ReturnType<typeof createDispatcher<TenantRef>>;
declare const applyCall: Authorized<ApplyCommand, TenantRef>;
declare const nullTenantCall: Authorized<ReadCommand, null>;
declare const readOnly: Pick<CommandHandlers, "catalog.read">;
declare const rest: Omit<Parameters<typeof createDispatcher<TenantRef>>[0], "handlers">;

export const refused = async () => {
  // @ts-expect-error an apply is not a run command: it has its own stream
  await dispatcher.run(applyCall);
  // @ts-expect-error a call without a tenant does not match the dispatcher's tenant type
  await dispatcher.run(nullTenantCall);
  // @ts-expect-error every run command needs a handler, and the one for the ledger is missing
  createDispatcher<TenantRef>({ ...rest, handlers: readOnly });

  return engineErrorCodes.unauthorizedCall;
};
