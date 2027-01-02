import { type Nullable } from "@thresholdkit/utilities";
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

type ArrayText = ReadonlyArray<Nullable<ArrayText | string>>;

// pg names no array type. Its parser of text[] splits any array into the text of its elements, with NULL as null.
const arrayOids = { int8: 1016, jsonb: 3807, numeric: 1231, text: 1009, timestamp: 1115 };
const splitArray: (value: string) => ArrayText = types.getTypeParser(arrayOids.text);

const parseElements = ({ elements, parse }: { elements: ArrayText; parse: (value: string) => unknown }): unknown[] =>
  elements.map((element) => {
    if (element === null) {
      return null;
    }

    return typeof element === "string" ? parse(element) : parseElements({ elements: element, parse });
  });

const parsedTypes = [
  // Exact only up to Number.MAX_SAFE_INTEGER (2^53 - 1); larger bigint values silently lose precision.
  { arrayOid: arrayOids.int8, oid: types.builtins.INT8, parse: Number },
  { arrayOid: arrayOids.numeric, oid: types.builtins.NUMERIC, parse: Number },
  { arrayOid: arrayOids.timestamp, oid: types.builtins.TIMESTAMP, parse: parseTimestamp },
  { arrayOid: arrayOids.jsonb, oid: types.builtins.JSONB, parse: parseJsonb }
];

// An array of a type is read as the type is, element by element.
const textParsers = new Map<number, (value: string) => unknown>(
  parsedTypes.flatMap(({ arrayOid, oid, parse }) => [
    [oid, parse],
    [arrayOid, (value: string) => parseElements({ elements: splitArray(value), parse })]
  ])
);

const TEXT_FORMAT = "text";

// Per pool, not types.setTypeParser: that registry is process-wide and would change the parsing of every other pg user.
// The cast is needed because pg types getTypeParser as an overload set that one arrow function cannot satisfy.
export const typeParsers: CustomTypesConfig = {
  getTypeParser: ((oid: number, format: Parameters<typeof types.getTypeParser>[1] = TEXT_FORMAT) =>
    (format === TEXT_FORMAT ? textParsers.get(oid) : undefined) ??
    types.getTypeParser(oid, format)) as CustomTypesConfig["getTypeParser"]
};
