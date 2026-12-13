import type { Authorized } from "../engine";
import type { EngineCommand } from "../engineCommand";

import { deepFreeze } from "./deepFreeze";

const DATA_CLONE_ERROR_NAME = "DataCloneError";

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const isPlainPrototype = (prototype: unknown): boolean =>
  prototype === Object.prototype || prototype === Array.prototype;

// Reads descriptors only, so no getter runs and no inherited value is consulted.
// Cycles are tolerated here; the clone keeps them and deepFreeze refuses them.
const assertPlainData = (value: object, seen: WeakSet<object>): void => {
  if (seen.has(value)) {
    return;
  }

  seen.add(value);

  if (!isPlainPrototype(Reflect.getPrototypeOf(value))) {
    throw new TypeError("Only plain data can be issued.");
  }

  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    const isArrayLength = Array.isArray(value) && key === "length";

    if (typeof key === "symbol" || descriptor === undefined || (!descriptor.enumerable && !isArrayLength)) {
      throw new TypeError(`Only enumerable string-keyed data can be issued: ${String(key)}.`);
    }

    if ("get" in descriptor || "set" in descriptor) {
      throw new TypeError(`Accessor properties cannot be issued: ${String(key)}.`);
    }

    if (isObject(descriptor.value)) {
      assertPlainData(descriptor.value, seen);
    }
  }
};

// structuredClone copies own enumerable data only and drops prototypes; it throws DataCloneError on Proxy and functions.
const toPlainSnapshot = <Call>(call: Call): Call => {
  try {
    return structuredClone(call);
  } catch (error) {
    if (error instanceof Error && error.name === DATA_CLONE_ERROR_NAME) {
      throw new TypeError("Call is not plain data.", { cause: error });
    }

    throw error;
  }
};

// Each issuer keeps its own registry, so a call issued by one issuer is not issued by another.
// issue never freezes the caller's object: it returns a frozen snapshot, and only that snapshot is registered.
export const createIssuer = <Ref>() => {
  const issuedCalls = new WeakSet<object>();

  return {
    isIssued: (call: object): boolean => issuedCalls.has(call),
    issue: <C extends EngineCommand>(call: Authorized<C, Ref>): Authorized<C, Ref> => {
      assertPlainData(call, new WeakSet());

      const snapshot = deepFreeze(toPlainSnapshot(call));

      issuedCalls.add(snapshot);

      return snapshot;
    }
  };
};
