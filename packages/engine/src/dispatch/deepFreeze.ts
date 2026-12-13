// Freezes in place. Input must be acyclic; a cycle would recurse forever.
export const deepFreeze = <Value>(value: Value): Value => {
  if (typeof value !== "object" || value === null) {
    return value;
  }

  for (const child of Object.values(value)) {
    deepFreeze(child);
  }

  return Object.freeze(value);
};
