import { type CustomTypesConfig, types } from "pg";

const parseTimestamp = (value: string) => {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${value}`);
  }

  return date;
};

const parseJsonb = (value: string) => {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Error(`Invalid JSONB value: ${value}`, { cause: error });
  }
};

const textParsers = new Map<number, (value: string) => unknown>([
  // Exact only up to Number.MAX_SAFE_INTEGER (2^53 - 1); larger bigint values silently lose precision.
  [types.builtins.INT8, Number],
  [types.builtins.NUMERIC, Number],
  [types.builtins.TIMESTAMP, parseTimestamp],
  [types.builtins.JSONB, parseJsonb]
]);

const TEXT_FORMAT = "text";

// Per pool, not types.setTypeParser: that registry is process-wide and would change the parsing of every other pg user.
// The cast is needed because pg types getTypeParser as an overload set that one arrow function cannot satisfy.
export const typeParsers: CustomTypesConfig = {
  getTypeParser: ((oid: number, format: Parameters<typeof types.getTypeParser>[1] = TEXT_FORMAT) =>
    (format === TEXT_FORMAT ? textParsers.get(oid) : undefined) ??
    types.getTypeParser(oid, format)) as CustomTypesConfig["getTypeParser"]
};
