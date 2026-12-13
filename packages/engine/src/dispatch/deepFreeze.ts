type Walk = { objects: object[]; path: WeakSet<object>; seen: WeakSet<object> };

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

// Checks every reachable own property (string, symbol and non-enumerable) before anything is frozen.
const collect = (value: object, walk: Walk): void => {
  if (walk.path.has(value)) {
    throw new TypeError("Cannot freeze a cyclic value.");
  }

  if (walk.seen.has(value)) {
    return;
  }

  walk.seen.add(value);
  walk.path.add(value);

  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);

    if (descriptor === undefined) {
      continue;
    }

    if ("get" in descriptor || "set" in descriptor) {
      throw new TypeError(`Cannot freeze an accessor property: ${String(key)}.`);
    }

    if (isObject(descriptor.value)) {
      collect(descriptor.value, walk);
    }
  }

  walk.path.delete(value);
  walk.objects.push(value);
};

// Two passes: cycles and accessors throw before any object is frozen, so a refused input is left unchanged.
// Only own properties are visited; prototypes are not frozen.
export const deepFreeze = <Value extends object>(value: Value): Value => {
  const objects: object[] = [];

  collect(value, { objects, path: new WeakSet(), seen: new WeakSet() });

  for (const object of objects) {
    Object.freeze(object);
  }

  return value;
};
