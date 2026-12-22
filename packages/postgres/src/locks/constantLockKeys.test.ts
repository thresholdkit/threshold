import { describe, expect, it } from "vite-plus/test";

import { instanceGateLockKey, catalogLockKey } from "./constantLockKeys";
import { lockClasses } from "./lockRegistry";

describe("constant lock keys", () => {
  it("the instance gate is the one fixed key", () => {
    expect(instanceGateLockKey).toStrictEqual([lockClasses.instanceGate, 0]);
  });

  it("the catalog key is the catalog class with key 0", () => {
    expect(catalogLockKey).toStrictEqual([lockClasses.catalog, 0]);
  });
});
