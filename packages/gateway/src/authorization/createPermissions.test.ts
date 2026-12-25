import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { createPermissions } from "./createPermissions";

describe("createPermissions", () => {
  it("maps each verb to the permission of the resource", () => {
    const pages = createPermissions("pages", ["create", "archive"]);

    expect(pages).toStrictEqual({ archive: "pages:archive", create: "pages:create" });
    expectTypeOf(pages).toEqualTypeOf<{ readonly archive: "pages:archive"; readonly create: "pages:create" }>();
  });

  it("does not compile for a verb outside the list", () => {
    const pages = createPermissions("pages", ["create"]);

    // @ts-expect-error archive is not a verb of pages
    expect(pages.archive).toBeUndefined();
  });
});
