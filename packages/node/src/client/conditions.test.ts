import { describe, expect, it } from "vite-plus/test";

import { conditionContent } from "./conditions";
import { createThreshold } from "./createThreshold";

const th = createThreshold({
  host: "http://localhost:3000",
  key: "key",
  structure: {
    grants: {
      models: { options: ["gpt", "claude", "llama"], type: "enumSet" },
      sso: { type: "boolean" },
      tier: { options: ["standard", "priority"], type: "enum" }
    },
    version: 1
  }
});

const models = th.grant("models");
const tier = th.grant("tier");

const otherModels = createThreshold({
  host: "http://localhost:3000",
  key: "key",
  structure: { grants: { models: { options: ["gpt", "mistral"], type: "enumSet" } }, version: 1 }
}).grant("models");

// A plain JavaScript caller is held by no types: `Reflect.apply` passes whatever it is given.
const callUntyped =
  ({ builder, given }: { builder: Function; given: unknown[] }) =>
  () =>
    Reflect.apply(builder, undefined, given);

const refusal = (code: string) => expect.objectContaining({ code });

describe("conditions on a grant reference", () => {
  it("the reference of a boolean is its condition", () => {
    expect(th.grant("sso")[conditionContent]).toStrictEqual({ asked: true, key: "sso", operator: "is" });
  });

  it("one option of a set is kept as it is", () => {
    expect(models.includes("gpt")[conditionContent]).toStrictEqual({
      asked: "gpt",
      key: "models",
      operator: "includes"
    });
  });

  it("one option of an enum is kept as it is", () => {
    expect(tier.is("standard")[conditionContent]).toStrictEqual({ asked: "standard", key: "tier", operator: "is" });
  });

  it("any asks for at least one", () => {
    expect(models.includes((q) => q.any("gpt", "claude"))[conditionContent]).toStrictEqual({
      asked: { any: ["gpt", "claude"] },
      key: "models",
      operator: "includes"
    });
  });

  it("all asks for every one", () => {
    expect(models.includes((q) => q.all("gpt", "claude"))[conditionContent]).toStrictEqual({
      asked: { all: ["gpt", "claude"] },
      key: "models",
      operator: "includes"
    });
  });

  it("any holds an all beside an option", () => {
    expect(models.includes((q) => q.any(q.all("gpt", "claude"), "llama"))[conditionContent]).toStrictEqual({
      asked: { any: [{ all: ["gpt", "claude"] }, "llama"] },
      key: "models",
      operator: "includes"
    });
  });

  it("all holds an any beside an option", () => {
    expect(models.includes((q) => q.all("gpt", q.any("claude", "llama")))[conditionContent]).toStrictEqual({
      asked: { all: ["gpt", { any: ["claude", "llama"] }] },
      key: "models",
      operator: "includes"
    });
  });

  it("deeper nesting keeps its shape, single items included", () => {
    expect(
      models.includes((q) => q.any(q.all(q.any("gpt"), q.all("claude")), "llama"))[conditionContent]
    ).toStrictEqual({
      asked: { any: [{ all: [{ any: ["gpt"] }, { all: ["claude"] }] }, "llama"] },
      key: "models",
      operator: "includes"
    });
  });

  it("any of an enum asks for one of the options", () => {
    expect(tier.is((q) => q.any("standard", "priority"))[conditionContent]).toStrictEqual({
      asked: { any: ["standard", "priority"] },
      key: "tier",
      operator: "is"
    });
  });

  it.each([
    { built: () => tier.is((q) => Reflect.apply(q.any, undefined, [])), name: "any of an enum" },
    { built: () => models.includes((q) => Reflect.apply(q.any, undefined, [])), name: "any" },
    { built: () => models.includes((q) => Reflect.apply(q.all, undefined, [])), name: "all" },
    { built: () => models.includes((q) => q.any("gpt", Reflect.apply(q.all, undefined, []))), name: "all in an any" },
    { built: () => models.includes((q) => q.all("gpt", Reflect.apply(q.any, undefined, []))), name: "any in an all" }
  ])("an empty combination throws: $name", ({ built }) => {
    expect(built).toThrow(refusal("empty_condition"));
  });

  it.each([
    { builder: tier.is, given: ["premium"], name: "is" },
    { builder: tier.is, given: [], name: "is without an option" },
    { builder: tier.is, given: [1n], name: "is with an option that is no text" },
    { builder: models.includes, given: ["premium"], name: "includes" },
    { builder: models.includes, given: [], name: "includes without an option" },
    { builder: models.includes, given: [["gpt"]], name: "includes with an array" }
  ])("an unknown option throws in plain JavaScript: $name", ({ builder, given }) => {
    expect(callUntyped({ builder, given })).toThrow(refusal("unknown_option"));
  });

  it.each([
    { built: () => tier.is((q) => Reflect.apply(q.any, undefined, ["standard", "premium"])), name: "any of an enum" },
    { built: () => models.includes((q) => Reflect.apply(q.any, undefined, ["premium"])), name: "any" },
    { built: () => models.includes((q) => Reflect.apply(q.all, undefined, ["gpt", "premium"])), name: "all" },
    {
      built: () => models.includes((q) => q.any("llama", Reflect.apply(q.all, undefined, ["premium"]))),
      name: "nested"
    },
    {
      built: () =>
        models.includes((q) => {
          const unknownInAny = () => Reflect.apply(q.any, undefined, ["premium"]);

          const inner = q.all("gpt", unknownInAny());

          return q.all(q.any(inner));
        }),
      name: "deeply nested"
    },
    {
      built: () => tier.is((q) => Reflect.apply(q.any, undefined, [q.any("standard")])),
      name: "a combination in any of an enum"
    }
  ])("an unknown option in a callback throws in plain JavaScript: $name", ({ built }) => {
    expect(built).toThrow(refusal("unknown_option"));
  });

  it.each([
    { given: () => undefined, name: "nothing" },
    { given: () => null, name: "null" },
    { given: () => "gpt", name: "an option" },
    { given: () => ({ any: ["gpt"] }), name: "an object of its own" },
    { given: () => models.includes("gpt"), name: "a condition" }
  ])("a callback that returns no combination throws in plain JavaScript: $name", ({ given }) => {
    expect(callUntyped({ builder: models.includes, given: [given] })).toThrow(refusal("invalid_condition"));
  });

  it("a callback that returns no combination is told what it needs", () => {
    expect(callUntyped({ builder: tier.is, given: [() => {}] })).toThrow(
      'The grant "tier" needs a callback that returns what its builder built.'
    );
  });

  it("an enum refuses the all of a set that has its key and options in another client", () => {
    const other = createThreshold({
      host: "http://localhost:3000",
      key: "key",
      structure: { grants: { tier: { options: ["standard", "priority"], type: "enumSet" } }, version: 1 }
    });

    other.grant("tier").includes((q) => {
      const both = q.all("standard", "priority");

      expect(() => tier.is(() => both)).toThrow(refusal("invalid_condition"));

      return both;
    });
  });

  it("a combination of another grant throws", () => {
    models.includes((q) => {
      const ofModels = q.any("gpt");

      expect(callUntyped({ builder: tier.is, given: [() => ofModels] })).toThrow(refusal("invalid_condition"));

      return ofModels;
    });
  });

  it("a combination with an option that only another client has throws", () => {
    otherModels.includes((q) => {
      const foreign = q.any("mistral");

      expect(callUntyped({ builder: models.includes, given: [() => foreign] })).toThrow(refusal("invalid_condition"));

      return foreign;
    });
  });

  it("a nested combination with an option that only another client has throws", () => {
    otherModels.includes((q) => {
      const foreign = q.any("mistral");

      expect(() => models.includes((ofModels) => Reflect.apply(ofModels.all, undefined, [foreign]))).toThrow(
        refusal("invalid_condition")
      );

      return foreign;
    });
  });

  it("a combination of another grant inside a set's own throws", () => {
    tier.is((q) => {
      const ofTier = q.any("standard");

      expect(() => models.includes((ofModels) => Reflect.apply(ofModels.any, undefined, [ofTier]))).toThrow(
        refusal("invalid_condition")
      );

      return ofTier;
    });
  });
});
