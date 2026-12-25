import { describe, expect, it } from "vite-plus/test";

import { membershipScopeOf } from "./defineStructure";

const workspace = { id: "w", kind: "workspace" };
const region = { id: "r", kind: "region" };
const instance = { kind: "instance" } as const;

describe("membershipScopeOf", () => {
  it("finds the containing scope of the membership kind", () => {
    expect(membershipScopeOf({ chain: [workspace, region, instance], membershipKind: "region" })).toBe(region);
  });

  it("finds the target itself", () => {
    expect(membershipScopeOf({ chain: [region, instance], membershipKind: "region" })).toBe(region);
  });

  it("falls back to the instance for a target above the membership kind", () => {
    expect(membershipScopeOf({ chain: [instance], membershipKind: "region" })).toBe(instance);
  });
});
