import { bindLocks, lockClasses } from "@thresholdkit/postgres";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { z } from "zod";

import type { Refused } from "../shared/refused";

import { separationOf } from "../testing/separation.testUtils";
import { createTestDb } from "../testing/testDb.testUtils";
import { type Tenancy, type TenantRefOf, type TenantSeparation, defineTenancy } from "./defineTenancy";
import { type SeparationFits } from "./separationFit";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();
const regionSchema = z
  .strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })
  .readonly()
  .brand<"RegionWorkspace">();
const numericSchema = z.strictObject({ workspaceId: z.number() }).readonly().brand<"Numeric">();
const optionalSchema = z
  .strictObject({ projectId: z.uuid().optional(), workspaceId: z.uuid() })
  .readonly()
  .brand<"Optional">();
const nestedSchema = z
  .strictObject({ workspaceId: z.strictObject({ id: z.uuid() }).readonly() })
  .readonly()
  .brand<"Nested">();
const emptySchema = z.strictObject({}).readonly().brand<"Empty">();
const mixedSchema = z
  .union([z.strictObject({ workspaceId: z.uuid() }), z.strictObject({ regionId: z.uuid(), workspaceId: z.uuid() })])
  .brand<"Mixed">();

type WorkspaceRef = z.output<typeof workspaceSchema>;
type RegionRef = z.output<typeof regionSchema>;
type MixedRef = z.output<typeof mixedSchema>;

const CATALOG_KEY_ID = 0;

const forced = defineTenancy as (definition: object) => unknown;

const { db } = createTestDb();

const workspaceSeparation = separationOf({ fields: { workspaceId: true } });
const regionSeparation = separationOf({ fields: { regionId: true, workspaceId: true } });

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
    expect(tenancy.binding.catalogLock(null)).toStrictEqual([lockClasses.catalog, CATALOG_KEY_ID]);
    expect(tenancy.scoping).toBeNull();
  });

  it("keeps the schema it was given", () => {
    expect(z.safeParse(tenancy.schema, null).success).toBe(true);
  });
});

describe("defineTenancy with a tenant", () => {
  it("returns the schema with the binding and scoping of its separation", () => {
    expect(defineTenancy({ schema: workspaceSchema, separatedBy: workspaceSeparation })).toStrictEqual({
      binding: workspaceSeparation.binding,
      schema: workspaceSchema,
      scoping: workspaceSeparation.scoping
    });
  });

  it("accepts a separation over two fields", () => {
    expect(defineTenancy({ schema: regionSchema, separatedBy: regionSeparation })).toStrictEqual({
      binding: regionSeparation.binding,
      schema: regionSchema,
      scoping: regionSeparation.scoping
    });
  });

  it("throws when a tenant schema comes without a separation", () => {
    expect(() => forced({ schema: workspaceSchema })).toThrow(TypeError);
  });

  it("throws when a tenant schema comes with a null separation", () => {
    expect(() => forced({ schema: workspaceSchema, separatedBy: null })).toThrow(TypeError);
  });

  it("throws when a nullable tenant schema comes without a separation", () => {
    expect(() => forced({ schema: workspaceSchema.nullable() })).toThrow(TypeError);
  });

  it("throws when the null schema comes with a separation", () => {
    expect(() => forced({ schema: z.null(), separatedBy: workspaceSeparation })).toThrow(TypeError);
  });
});

describe("defineTenancy types", () => {
  it("infers the reference of each schema", () => {
    const none = defineTenancy({ schema: z.null() });
    const one = defineTenancy({ schema: workspaceSchema, separatedBy: workspaceSeparation });
    const two = defineTenancy({ schema: regionSchema, separatedBy: regionSeparation });

    expectTypeOf<TenantRefOf<typeof none>>().toEqualTypeOf<null>();
    expectTypeOf<TenantRefOf<typeof one>>().toEqualTypeOf<WorkspaceRef>();
    expectTypeOf<TenantRefOf<typeof two>>().toEqualTypeOf<RegionRef>();
    expectTypeOf(none).toEqualTypeOf<Tenancy<null>>();
  });

  it("refuses a hand-built tenancy with null scoping for a tenant", () => {
    const acceptTenancy = (tenancy: Tenancy<WorkspaceRef>) => tenancy;
    const handBuilt = { binding: workspaceSeparation.binding, schema: workspaceSchema, scoping: null };

    // @ts-expect-error a tenant needs scoping
    expect(acceptTenancy(handBuilt).scoping).toBeNull();
  });
});

describe("defineTenancy refuses a schema outside the tenant rules", () => {
  it("refuses a schema that is not a branded object", () => {
    // The schema constraint refuses these: a tenant schema must be a branded object, whatever the separation.
    const unbranded = z.strictObject({ workspaceId: z.uuid() });

    const refused = () => {
      // @ts-expect-error an unbranded schema
      defineTenancy({ schema: unbranded, separatedBy: workspaceSeparation });
      // @ts-expect-error a plain string
      defineTenancy({ schema: z.string(), separatedBy: workspaceSeparation });
      // @ts-expect-error a nullable tenant
      defineTenancy({ schema: workspaceSchema.nullable(), separatedBy: workspaceSeparation });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a null schema with a separation, because the null form takes none", () => {
    const refused = () => {
      // @ts-expect-error a null schema takes no separation
      defineTenancy({ schema: z.null(), separatedBy: workspaceSeparation });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("requires a separation for a tenant schema", () => {
    const refused = () => {
      // @ts-expect-error separatedBy is missing
      defineTenancy({ schema: workspaceSchema });
    };

    expect(refused).toBeTypeOf("function");
  });
});

describe("defineTenancy refuses a separation that does not match its schema", () => {
  it("refuses a schema field the separation leaves out, a misspelled field and an extra field", () => {
    const refused = () => {
      // @ts-expect-error regionId is left out of the separation
      defineTenancy({ schema: regionSchema, separatedBy: workspaceSeparation });
      // @ts-expect-error a field name is misspelled
      defineTenancy({ schema: workspaceSchema, separatedBy: separationOf({ fields: { workspaceID: true } }) });
      defineTenancy({
        schema: workspaceSchema,
        // @ts-expect-error the separation has a field the schema does not have
        separatedBy: separationOf({ fields: { regionId: true, workspaceId: true } })
      });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a binding that reads fields the separation does not list", () => {
    const refused = () =>
      defineTenancy({
        schema: workspaceSchema,
        separatedBy: {
          // @ts-expect-error the binding reads fields that the separation does not list
          binding: regionSeparation.binding,
          fields: { workspaceId: true },
          scoping: workspaceSeparation.scoping
        }
      });

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a field that is not a string", () => {
    const refused = () => {
      // @ts-expect-error a separating field is not a string
      defineTenancy({ schema: numericSchema, separatedBy: workspaceSeparation });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses an optional field, which may be absent", () => {
    const optionalSeparation = separationOf({ fields: { projectId: true, workspaceId: true } });
    const refused = () =>
      defineTenancy({
        schema: optionalSchema,
        // @ts-expect-error projectId is optional, so it cannot separate tenants
        separatedBy: optionalSeparation
      });

    expect(refused).toBeTypeOf("function");
  });

  it("refuses an object field, which is not a string", () => {
    const refused = () =>
      defineTenancy({
        schema: nestedSchema,
        // @ts-expect-error workspaceId is an object, not a string
        separatedBy: workspaceSeparation
      });

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a union member that the separation does not fit", () => {
    const refused = () => {
      // @ts-expect-error the second member has regionId, which the separation does not list
      defineTenancy({ schema: mixedSchema, separatedBy: workspaceSeparation });
      // @ts-expect-error the first member has no regionId, which the separation names
      defineTenancy({ schema: mixedSchema, separatedBy: regionSeparation });
    };

    expect(refused).toBeTypeOf("function");
  });

  it("refuses a schema with no field, and a separation with no field", () => {
    const refused = () => {
      // @ts-expect-error the schema has no field to separate tenants by
      defineTenancy({ schema: emptySchema, separatedBy: workspaceSeparation });
      // @ts-expect-error a separation with no field separates nothing
      defineTenancy({ schema: workspaceSchema, separatedBy: separationOf({ fields: {} }) });
    };

    expect(refused).toBeTypeOf("function");
  });
});

describe("the refusal messages name the field", () => {
  it("names the missing, unknown, non-string, optional and union-member fields", () => {
    expectTypeOf<SeparationFits<WorkspaceRef, "workspaceId">>().toEqualTypeOf<unknown>();
    expectTypeOf<SeparationFits<RegionRef, "workspaceId">>().toEqualTypeOf<
      Refused<"separatedBy leaves out the schema field regionId">
    >();
    expectTypeOf<SeparationFits<WorkspaceRef, "workspaceId" | "regionId">>().toEqualTypeOf<
      Refused<"separatedBy names regionId, which the schema does not have">
    >();
    expectTypeOf<SeparationFits<{ workspaceId: number }, "workspaceId">>().toEqualTypeOf<
      Refused<"the schema field workspaceId must be a required string to separate tenants">
    >();
    expectTypeOf<SeparationFits<MixedRef, "workspaceId">>().toEqualTypeOf<
      Refused<"separatedBy leaves out the schema field regionId">
    >();
    expectTypeOf<SeparationFits<Record<never, never>, "workspaceId">>().toEqualTypeOf<
      Refused<"the schema has no field to separate tenants by">
    >();
  });
});

describe("defineTenancy refuses an annotated separation whose fields are incomplete", () => {
  it("refuses an annotated separation whose fields lack a key", () => {
    const { binding, scoping } = regionSeparation;
    const missingKey = {
      binding,
      // @ts-expect-error workspaceId is missing from the record
      fields: { regionId: true },
      scoping
    } as const satisfies TenantSeparation<"regionId" | "workspaceId">;

    expect(missingKey.fields).toStrictEqual({ regionId: true });
  });
});
