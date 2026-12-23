import { describe, expect, it } from "vite-plus/test";

import { inLockOrder } from "./lockOwnerRows";

describe("inLockOrder", () => {
  it("lists outer kinds first, ids by code units, each scope once and the instance never", () => {
    const scopes = [
      { id: "a", kind: "folder" },
      { id: "a", kind: "workspace" },
      { kind: "instance" },
      { id: "B", kind: "folder" },
      { id: "a", kind: "folder" }
    ] as const;

    expect(inLockOrder({ scopeKinds: ["instance", "workspace", "folder"], scopes })).toStrictEqual([
      { id: "a", kind: "workspace" },
      { id: "B", kind: "folder" },
      { id: "a", kind: "folder" }
    ]);
  });

  it("keeps both scopes when their kind and id join to the same text", () => {
    const scopes = [
      { id: "b:c", kind: "a" },
      { id: "c", kind: "a:b" }
    ] as const;

    expect(inLockOrder({ scopeKinds: ["a", "a:b"], scopes })).toStrictEqual(scopes);
  });
});
