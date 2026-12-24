import { types } from "pg";
import { describe, expect, it } from "vite-plus/test";

import { typeParsers } from "./typeParsers";

const SEVEN = 7;
const AMOUNT = 1.25;

const parse = ({ oid, text }: { oid: number; text: string }) => typeParsers.getTypeParser(oid, "text")(text);

describe("typeParsers", () => {
  it.each([
    { text: "1.25", value: 1.25 },
    { text: "0.29", value: 0.29 },
    { text: "0.00", value: 0 },
    { text: "9007199254740991", value: Number.MAX_SAFE_INTEGER },
    { text: "-9007199254740991", value: Number.MIN_SAFE_INTEGER }
  ])("reads NUMERIC $text as a number", ({ text, value }) => {
    expect(parse({ oid: types.builtins.NUMERIC, text })).toBe(value);
  });

  it.each([
    { text: "0", value: 0 },
    { text: "9007199254740991", value: Number.MAX_SAFE_INTEGER },
    { text: "-9007199254740991", value: Number.MIN_SAFE_INTEGER }
  ])("reads INT8 $text as a number", ({ text, value }) => {
    expect(parse({ oid: types.builtins.INT8, text })).toBe(value);
  });

  it("reads TIMESTAMP as a Date and rejects an invalid one", () => {
    expect(parse({ oid: types.builtins.TIMESTAMP, text: "2026-01-02 03:04:05" })).toBeInstanceOf(Date);
    expect(() => parse({ oid: types.builtins.TIMESTAMP, text: "not a date" })).toThrow(
      "Invalid date value: not a date"
    );
  });

  it("reads JSONB as a parsed value and rejects invalid JSON", () => {
    expect(parse({ oid: types.builtins.JSONB, text: '{"a":[1]}' })).toEqual({ a: [1] });
    expect(() => parse({ oid: types.builtins.JSONB, text: "{" })).toThrow("Invalid JSONB value: {");
  });

  it("keeps the parse failure as the cause of an invalid JSONB value", () => {
    expect.assertions(1);

    try {
      parse({ oid: types.builtins.JSONB, text: "{" });
    } catch (error) {
      expect(error).toHaveProperty("cause");
    }
  });

  it.each([
    { oid: 1016, text: "{1,NULL,9007199254740993}", value: [1, null, Number.MAX_SAFE_INTEGER + 1] },
    { oid: 1231, text: "{{1.25},{NULL}}", value: [[AMOUNT], [null]] },
    { oid: 1115, text: '{"2026-01-02 03:04:05",NULL}', value: [new Date("2026-01-02 03:04:05"), null] },
    { oid: 3807, text: String.raw`{"{\"a\": 1}","null",NULL}`, value: [{ a: 1 }, null, null] },
    { oid: 1016, text: "{}", value: [] }
  ])("reads each element of the array $text as its scalar type", ({ oid, text, value }) => {
    expect(parse({ oid, text })).toStrictEqual(value);
  });

  it("leaves other types to the pg defaults", () => {
    expect(parse({ oid: types.builtins.INT4, text: "7" })).toBe(SEVEN);
  });

  it("does not change the process-wide parsers", () => {
    expect(types.getTypeParser(types.builtins.INT8, "text")("9007199254740993")).toBe("9007199254740993");
  });
});
