import { type GrantSpec, issueSchema } from "@thresholdkit/migration-protocol";
import { assert, describe, expect, it } from "vite-plus/test";

import type { CatalogModel } from "./readCatalogModel";

import { applyOp } from "./applyOp";

const LONGEST_KEY = 100;
const LONGEST_PATH_KEY = 255;
const LONGEST_OPTION = 100;
const LONGEST_DESCRIPTION = 200;

const emptyCatalog = { grants: {}, limits: {}, namespaces: {}, plans: {} } satisfies CatalogModel;

const create = ({
  catalog = emptyCatalog,
  description,
  key = "sso",
  spec = { type: "boolean" }
}: { catalog?: CatalogModel; description?: string; key?: string; spec?: GrantSpec } = {}) =>
  applyOp({ catalog, op: { definition: "grant", description, key, op: "create", spec } });

const issuesOf = (output: ReturnType<typeof create>) => (output.ok ? [] : (output.issues ?? []));

const reasonsOf = (output: ReturnType<typeof create>) =>
  issuesOf(output).map(({ code, params }) => ({ code, ...params }));

const integer = ({ max, min }: { max?: number; min?: number }): GrantSpec => ({
  max,
  min,
  type: "number",
  valueType: "integer"
});

const decimal = ({ max, min }: { max?: number; min?: number }): GrantSpec => ({
  max,
  min,
  type: "number",
  valueType: "decimal"
});

const options = (...list: string[]): GrantSpec => ({ options: list, type: "enumSet" });

describe("creating a grant", () => {
  it("adds the grant to the catalog, normalized, without warnings", () => {
    const output = create({ key: "models", spec: { options: ["small", "large"], type: "enumSet" } });

    expect(output).toStrictEqual({
      catalog: {
        grants: { models: { options: ["large", "small"], type: "enumSet" } },
        limits: {},
        namespaces: {},
        plans: {}
      },
      ok: true,
      warnings: []
    });
  });

  it("accepts a grant named constructor as an own entry", () => {
    const output = create({ key: "constructor" });

    assert(output.ok);
    expect(Object.entries(output.catalog.grants)).toStrictEqual([["constructor", { type: "boolean" }]]);
  });

  it.each([
    { key: "ab", what: "of 2 characters" },
    { key: "k".repeat(LONGEST_KEY), what: "of 100 characters" },
    { key: "AI.models:v2_x-1", what: "with every kind of character" }
  ])("accepts a key $what", ({ key }) => {
    expect(create({ key }).ok).toBe(true);
  });

  it.each([
    { key: "a", what: "of 1 character" },
    { key: "k".repeat(LONGEST_KEY + 1), what: "of 101 characters" },
    { key: "k".repeat(LONGEST_PATH_KEY), what: "of 255 characters" },
    { key: "history days", what: "with a space" },
    { key: "__proto__", what: "that a catalog read would drop" }
  ])("refuses a key $what", ({ key }) => {
    const output = create({ key });

    expect(output).toMatchObject({ code: "invalid_configuration", ok: false });
    expect(reasonsOf(output)).toStrictEqual([{ code: "invalid_key", key }]);
    expect(issuesOf(output).map((issue) => issueSchema.safeParse(issue).success)).toStrictEqual([true]);
  });

  it("refuses a key that exists with its path", () => {
    const catalog = { ...emptyCatalog, grants: { sso: { type: "boolean" } } } satisfies CatalogModel;

    expect(create({ catalog })).toStrictEqual({
      code: "already_exists",
      detail: '"sso" already exists as a grant',
      ok: false,
      path: [{ key: "sso", kind: "grant" }]
    });
  });

  it("answers a whole refusal for one problem", () => {
    expect(create({ key: "models", spec: options() })).toStrictEqual({
      code: "invalid_configuration",
      detail: 'The grant "models" is not valid',
      issues: [
        {
          code: "empty_options",
          message: "An enum grant needs at least one option",
          params: {},
          path: [{ key: "models", kind: "grant" }]
        }
      ],
      ok: false
    });
  });

  it.each([
    { character: "d", what: "characters" },
    { character: "🔑", what: "emoji" }
  ])("accepts a description of 200 $what", ({ character }) => {
    expect(create({ description: character.repeat(LONGEST_DESCRIPTION) }).ok).toBe(true);
  });

  it.each([
    { character: "d", what: "characters" },
    { character: "🔑", what: "emoji" }
  ])("refuses a description of 201 $what", ({ character }) => {
    const output = create({ description: character.repeat(LONGEST_DESCRIPTION + 1) });

    expect(reasonsOf(output)).toStrictEqual([{ code: "description_too_long", max: 200 }]);
  });

  it.each([
    { spec: options("o"), what: "an option of 1 character" },
    { spec: options("o".repeat(LONGEST_OPTION)), what: "an option of 100 characters" },
    { spec: integer({ max: 5, min: 5 }), what: "an integer minimum equal to the maximum" },
    { spec: integer({ max: 9_007_199_254_740_991, min: -9_007_199_254_740_991 }), what: "the widest integers" },
    { spec: decimal({ max: 0.25, min: -12.75 }), what: "two-decimal bounds" },
    { spec: decimal({ max: 70_368_744_177_663.99 }), what: "the largest decimal bounds" },
    { spec: integer({ min: 1 }), what: "a minimum alone" }
  ])("accepts $what", ({ spec }) => {
    expect(create({ spec }).ok).toBe(true);
  });

  it.each([
    { expected: [{ code: "invalid_option", option: "" }], spec: options(""), what: "an empty option" },
    {
      expected: [{ code: "invalid_option", option: "o".repeat(LONGEST_OPTION + 1) }],
      spec: options("o".repeat(LONGEST_OPTION + 1)),
      what: "an option of 101 characters"
    },
    {
      expected: [{ code: "invalid_option", option: "large model" }],
      spec: options("large model"),
      what: "an option with a space"
    },
    {
      expected: [{ code: "duplicate_option", option: "large" }],
      spec: options("large", "large", "large"),
      what: "an option listed three times, once"
    },
    {
      expected: [{ bound: "min", code: "invalid_bounds", reason: "not_integer", value: 1.5 }],
      spec: integer({ min: 1.5 }),
      what: "a fraction as an integer bound"
    },
    {
      expected: [{ bound: "max", code: "invalid_bounds", reason: "not_safe", value: 9_007_199_254_740_992 }],
      spec: integer({ max: 9_007_199_254_740_992 }),
      what: "an integer bound above the safe integers"
    },
    {
      expected: [{ bound: "max", code: "invalid_bounds", reason: "too_many_decimals", scale: 2, value: 0.255 }],
      spec: decimal({ max: 0.255 }),
      what: "a decimal bound with three places"
    },
    {
      expected: [{ bound: "min", code: "invalid_bounds", reason: "too_many_decimals", scale: 2, value: 1e-7 }],
      spec: decimal({ min: 1e-7 }),
      what: "a tiny decimal bound"
    },
    {
      expected: [{ bound: "max", code: "invalid_bounds", reason: "not_safe", value: 1e21 }],
      spec: decimal({ max: 1e21 }),
      what: "a decimal bound of 1e21"
    },
    {
      expected: [{ bound: "min", code: "invalid_bounds", reason: "not_safe", value: -70_368_744_177_664 }],
      spec: decimal({ min: -70_368_744_177_664 }),
      what: "a decimal bound whose decimals would not be exact"
    },
    {
      expected: [{ code: "invalid_bounds", max: 1, min: 2, reason: "min_above_max" }],
      spec: integer({ max: 1, min: 2 }),
      what: "a minimum above the maximum"
    },
    {
      expected: [{ code: "invalid_bounds", max: 0.25, min: 0.5, reason: "min_above_max" }],
      spec: decimal({ max: 0.25, min: 0.5 }),
      what: "a decimal minimum above the maximum"
    }
  ])("refuses $what", ({ expected, spec }) => {
    const output = create({ spec });

    expect(output).toMatchObject({ code: "invalid_configuration", ok: false });
    expect(reasonsOf(output)).toStrictEqual(expected);
  });

  it("names the value in the message", () => {
    const output = create({ spec: decimal({ max: 0.255 }) });

    expect(issuesOf(output).map(({ message }) => message)).toStrictEqual([
      "The max 0.255 has more than 2 decimal places"
    ]);
  });

  it("answers every problem of the description and the bounds at once", () => {
    const output = create({ description: "d".repeat(LONGEST_DESCRIPTION + 1), spec: integer({ max: 2.5, min: 1.5 }) });

    expect(issuesOf(output).map(({ code }) => code)).toStrictEqual([
      "description_too_long",
      "invalid_bounds",
      "invalid_bounds"
    ]);
  });

  it("answers every problem of the options at once", () => {
    const output = create({ spec: options("large", "x y", "large") });

    expect(reasonsOf(output)).toStrictEqual([
      { code: "invalid_option", option: "x y" },
      { code: "duplicate_option", option: "large" }
    ]);
  });
});
