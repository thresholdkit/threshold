import type { Transaction } from "kysely";

import { expectTypeOf } from "vite-plus/test";

import type { TenantBinding } from "./storageHooks";

import { catalogLockKey } from "../locks/constantLockKeys";
import { defineTenantBinding } from "./defineTenantBinding";

type BoardsDb = { boards: { id: string } };

const passthrough = defineTenantBinding({
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
});

const byWorkspace = defineTenantBinding({
  bind: async ({ tx }) => tx,
  catalogLock: (_tenant: { workspaceId: string }) => catalogLockKey
});

export const passthroughIsNull = () => expectTypeOf(passthrough).toEqualTypeOf<TenantBinding<null>>();

export const tenantIsInferred = () => expectTypeOf(byWorkspace).toEqualTypeOf<TenantBinding<{ workspaceId: string }>>();

export const bindKeepsTheDatabase = async (tx: Transaction<BoardsDb>) => {
  const bound = await passthrough.bind({ lock: "shared", tenant: null, tx });

  expectTypeOf(bound).toEqualTypeOf<Transaction<BoardsDb>>();
};
