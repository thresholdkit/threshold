import { describe, expect, it } from "vite-plus/test";

import { toTargetScope } from "./targetScope";

const scopeKinds = ["instance", "workspace"] as const;
const defaultScope = { kind: "instance" } as const;
const read = (target: string) => toTargetScope({ defaultScope, scopeKinds, target });

describe("toTargetScope", () => {
  it("reads the instance and a scope of a known kind", () => {
    expect(read("instance")).toStrictEqual({ ok: true, scope: { kind: "instance" } });
    expect(read("workspace:w1")).toStrictEqual({ ok: true, scope: { id: "w1", kind: "workspace" } });
  });

  it("takes the default only when there is no value", () => {
    expect(toTargetScope({ defaultScope, scopeKinds, target: null })).toStrictEqual({ ok: true, scope: defaultScope });
    expect(toTargetScope({ scopeKinds, target: null })).toStrictEqual({ code: "target_missing", ok: false });
  });

  it.each([
    "",
    " ",
    " instance",
    "instance ",
    "Instance",
    "instance:",
    "instance:w1",
    "workspace",
    "constructor",
    "workspace:",
    ":w1",
    ":",
    "workspace:w1:w2",
    "workspace::w1",
    "workspace: w1",
    "workspace:w1\n"
  ])("refuses the malformed value %j despite a default", (target) => {
    expect(read(target)).toStrictEqual({ code: "target_invalid", ok: false });
  });

  it.each(["region:r1", "Workspace:w1", "constructor:w1", "__proto__:w1", "toString:w1"])(
    "refuses the unknown kind in %j",
    (target) => {
      expect(read(target)).toStrictEqual({ code: "scope_unavailable", ok: false });
    }
  );
});
