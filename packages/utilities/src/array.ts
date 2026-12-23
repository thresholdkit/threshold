// The values in the order of their first appearance, each once. Objects are compared by reference.
export const unique = <Value>(values: Iterable<Value>) => [...new Set(values)];
