import {
  type TenantBinding,
  type TrackScoping,
  bindLocks,
  catalogLockKey,
  componentTenancies
} from "@thresholdkit/postgres";
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { type MigrationProvider } from "kysely/migration";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { z } from "zod";

import { type Tenancy, type TenantRefOf, defineTenancy } from "./defineTenancy";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();
const regionSchema = z
  .strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })
  .readonly()
  .brand<"RegionWorkspace">();

type WorkspaceRef = z.output<typeof workspaceSchema>;
type RegionRef = z.output<typeof regionSchema>;

const policyTrack = {
  name: "tenancy_fixture",
  provider: { getMigrations: async () => ({}) },
  schema: "tenancy_fixture",
  tenancy: componentTenancies.instance
} satisfies TrackScoping["track"];

const scoping = {
  track: policyTrack,
  wrapMigrations: (provider: MigrationProvider) => provider
} satisfies TrackScoping;

const workspaceBinding = {
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
} satisfies TenantBinding<WorkspaceRef>;

const regionBinding = {
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
} satisfies TenantBinding<RegionRef>;

const db = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new PostgresIntrospector(kysely),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

describe("defineTenancy with a null tenant", () => {
  const tenancy = defineTenancy({ schema: z.null() });

  it("binds without touching the transaction", async () => {
    const same = await db.transaction().execute(async (tx) => {
      const bound = await tenancy.binding.bind({ lock: bindLocks.shared, tenant: null, tx });

      return bound === tx;
    });

    expect(same).toBe(true);
  });

  it("uses the catalog lock key and has no scoping", () => {
    expect(tenancy.binding.catalogLock(null)).toStrictEqual([2, 0]);
    expect(tenancy.scoping).toBeNull();
  });

  it("keeps the schema it was given", () => {
    expect(z.safeParse(tenancy.schema, null).success).toBe(true);
  });
});

describe("defineTenancy with a tenant", () => {
  it("returns the definition unchanged", () => {
    const definition = { binding: workspaceBinding, schema: workspaceSchema, scoping };

    expect(defineTenancy(definition)).toBe(definition);
  });

  it("throws when a cast leaves out the hooks of a tenant schema", () => {
    // @ts-expect-error a tenant schema without hooks does not compile; the cast simulates a caller that forces it
    const forced = defineTenancy as (definition: { schema: typeof workspaceSchema }) => unknown;

    expect(() => forced({ schema: workspaceSchema })).toThrow(TypeError);
  });
});

describe("defineTenancy types", () => {
  it("infers the reference of each schema", () => {
    const none = defineTenancy({ schema: z.null() });
    const one = defineTenancy({ binding: workspaceBinding, schema: workspaceSchema, scoping });
    const two = defineTenancy({ binding: regionBinding, schema: regionSchema, scoping });

    expectTypeOf<TenantRefOf<typeof none>>().toEqualTypeOf<null>();
    expectTypeOf<TenantRefOf<typeof one>>().toEqualTypeOf<WorkspaceRef>();
    expectTypeOf<TenantRefOf<typeof two>>().toEqualTypeOf<RegionRef>();
    expectTypeOf(none).toEqualTypeOf<Tenancy<null>>();
  });

  it("refuses incomplete or unsafe definitions", () => {
    const withoutTrack = { wrapMigrations: scoping.wrapMigrations };
    const unbranded = z.strictObject({ workspaceId: z.uuid() });
    const nullable = workspaceSchema.nullable();

    const refused = () => {
      // @ts-expect-error binding is missing
      defineTenancy({ schema: workspaceSchema, scoping });
      // @ts-expect-error scoping is missing
      defineTenancy({ binding: workspaceBinding, schema: workspaceSchema });
      // @ts-expect-error the policy track is missing
      defineTenancy({ binding: workspaceBinding, schema: workspaceSchema, scoping: withoutTrack });
      // @ts-expect-error an unbranded schema
      defineTenancy({ binding: workspaceBinding, schema: unbranded, scoping });
      // @ts-expect-error a plain string
      defineTenancy({ binding: workspaceBinding, schema: z.string(), scoping });
      // @ts-expect-error a nullable tenant
      defineTenancy({ binding: workspaceBinding, schema: nullable, scoping });
      // @ts-expect-error a null schema takes no scoping
      defineTenancy({ schema: z.null(), scoping });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a hand-built tenancy with null scoping for a tenant", () => {
    // @ts-expect-error a tenant needs scoping
    const handBuilt: Tenancy<WorkspaceRef> = { binding: workspaceBinding, schema: workspaceSchema, scoping: null };

    expect(handBuilt.scoping).toBeNull();
  });
});
