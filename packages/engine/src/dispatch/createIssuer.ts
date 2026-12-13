import type { Authorized } from "../engine";
import type { EngineCommand } from "../engineCommand";

import { deepFreeze } from "./deepFreeze";

// Each issuer keeps its own registry, so a call issued by one issuer is not issued by another.
export const createIssuer = <Ref>() => {
  const issuedCalls = new WeakSet<object>();

  return {
    isIssued: (call: object): boolean => issuedCalls.has(call),
    issue: <C extends EngineCommand>(call: Authorized<C, Ref>): Authorized<C, Ref> => {
      issuedCalls.add(deepFreeze(call));

      return call;
    }
  };
};
