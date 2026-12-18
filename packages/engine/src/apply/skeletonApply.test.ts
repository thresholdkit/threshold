import { describe, expect, it } from "vite-plus/test";

import { skeletonApply } from "./skeletonApply";

describe("skeletonApply", () => {
  it("accepts an op and returns no warnings", async () => {
    await expect(skeletonApply({ definition: "namespace", op: "create" })).resolves.toStrictEqual({ warnings: [] });
  });
});
