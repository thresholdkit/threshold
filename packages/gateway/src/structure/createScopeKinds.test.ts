import { expect, expectTypeOf, it } from "vite-plus/test";

import { createScopeKinds } from "./createScopeKinds";

it("names each kind and the instance, and lists the instance first, then the names as written", () => {
  const scopeKinds = createScopeKinds(["workspace", "board"]);

  expect([scopeKinds.instance, scopeKinds.workspace, scopeKinds.board]).toStrictEqual([
    "instance",
    "workspace",
    "board"
  ]);
  expect(scopeKinds.all()).toStrictEqual(["instance", "workspace", "board"]);
  expectTypeOf(scopeKinds.workspace).toEqualTypeOf<"workspace">();
  expectTypeOf(scopeKinds.all()).toEqualTypeOf<readonly ["instance", "workspace", "board"]>();
});

it("keeps its kinds when the caller changes the list it gave or the list it got", () => {
  const names = ["board"] as const;
  const scopeKinds = createScopeKinds(names);

  (names as unknown as string[]).push("page");
  (scopeKinds.all() as unknown as string[]).push("page");

  expect(scopeKinds.all()).toStrictEqual(["instance", "board"]);
});
