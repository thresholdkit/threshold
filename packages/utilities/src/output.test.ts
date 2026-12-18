import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { FailureOutput, SuccessOutput } from "./types";

import { nook, ok } from "./output";

describe("ok", () => {
  it("returns only the success flag without data", () => {
    expect(ok()).toStrictEqual({ ok: true });

    expectTypeOf(ok()).toEqualTypeOf<{ ok: true }>();
    expectTypeOf(ok()).toEqualTypeOf<SuccessOutput>();
  });

  it("spreads data next to the success flag", () => {
    const result = ok({ projectId: "p1" });

    expect(result).toStrictEqual({ ok: true, projectId: "p1" });

    expectTypeOf(result).toEqualTypeOf<SuccessOutput<{ projectId: string }>>();
  });

  it("infers the literal flag without as const", () => {
    expectTypeOf(ok({ count: 1 }).ok).toEqualTypeOf<true>();
  });
});

describe("nook", () => {
  it("spreads data next to the failure flag", () => {
    const result = nook({ reason: "notFound" as const });

    expect(result).toStrictEqual({ ok: false, reason: "notFound" });

    expectTypeOf(result).toEqualTypeOf<FailureOutput<{ reason: "notFound" }>>();
  });

  it("infers the literal flag without as const", () => {
    expectTypeOf(nook({ reason: "x" }).ok).toEqualTypeOf<false>();
  });
});

describe("SuccessOutput without data", () => {
  it("means the success flag alone", () => {
    expectTypeOf<SuccessOutput>().toEqualTypeOf<{ ok: true }>();
  });

  it("refuses a failure", () => {
    expectTypeOf<{ ok: false }>().not.toExtend<SuccessOutput>();
  });

  it("narrows a union with FailureOutput on ok", () => {
    const narrow = (result: FailureOutput<{ reason: string }> | SuccessOutput) => {
      if (result.ok) {
        expectTypeOf(result).toEqualTypeOf<SuccessOutput>();

        return null;
      }

      expectTypeOf(result).toEqualTypeOf<FailureOutput<{ reason: string }>>();

      return result.reason;
    };

    expect(narrow(nook({ reason: "x" }))).toBe("x");
    expect(narrow(ok())).toBeNull();
  });
});
