import { describe, expect, it } from "vite-plus/test";

import { instanceGateLockKey, noTenancyCatalogLockKey } from "./constantLockKeys";
import { lockClasses } from "./lockRegistry";

describe("constant lock keys", () => {
  it("the instance gate is the one fixed key", () => {
    expect(instanceGateLockKey).toStrictEqual([lockClasses.instanceGate, 0]);
  });

  it("the catalog without tenancy is the catalog class with key 0", () => {
    expect(noTenancyCatalogLockKey).toStrictEqual([lockClasses.catalog, 0]);
  });
});
