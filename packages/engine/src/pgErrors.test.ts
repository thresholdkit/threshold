import { describe, expect, it } from "vite-plus/test";

import { getErrorCode, getErrorConstraint, isDataFault } from "./pgErrors";

const errorWith = (properties: object): Error => Object.assign(new Error("x"), properties);

describe("getErrorCode", () => {
  it("reads a string code from an Error", () => {
    expect(getErrorCode(errorWith({ code: "23505" }))).toBe("23505");
  });

  it("returns null for a non-Error", () => {
    expect(getErrorCode({ code: "23505" })).toBeNull();
  });

  it("returns null for a numeric code", () => {
    expect(getErrorCode(errorWith({ code: 23_505 }))).toBeNull();
  });

  it("returns null for a missing code", () => {
    expect(getErrorCode(new Error("x"))).toBeNull();
  });
});

describe("getErrorConstraint", () => {
  it("returns the constraint name", () => {
    expect(getErrorConstraint(errorWith({ constraint: "projects_slug_key" }))).toBe("projects_slug_key");
  });

  it("returns null when no constraint is named", () => {
    expect(getErrorConstraint(new Error("x"))).toBeNull();
  });
});

describe("isDataFault", () => {
  it("is true for SQLSTATE classes 22 and 23", () => {
    expect(isDataFault(errorWith({ code: "22P02" }))).toBe(true);
    expect(isDataFault(errorWith({ code: "23505" }))).toBe(true);
  });

  it("is false for other SQLSTATE classes, Node errno codes and missing codes", () => {
    expect(isDataFault(errorWith({ code: "40001" }))).toBe(false);
    expect(isDataFault(errorWith({ code: "ENOSPC" }))).toBe(false);
    expect(isDataFault(new Error("x"))).toBe(false);
  });
});
