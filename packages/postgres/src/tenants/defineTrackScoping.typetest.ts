import { expectTypeOf } from "vite-plus/test";

import { componentTenancies } from "../tracks/componentDescriptor";
import { defineTrackScoping } from "./defineTrackScoping";

const provider = { getMigrations: async () => ({}) };

const withReconcile = defineTrackScoping({
  reconcile: async () => ({ ok: true, value: undefined }),
  track: { name: "policy_guard", provider, schema: "policy_guard", tenancy: componentTenancies.instance },
  wrapMigrations: (migrations) => migrations
});

const withoutReconcile = defineTrackScoping({
  track: { name: "policy_guard", provider, schema: "policy_guard", tenancy: componentTenancies.instance },
  wrapMigrations: (migrations) => migrations
});

export const exactNames = () => {
  expectTypeOf(withoutReconcile.track.name).toEqualTypeOf<"policy_guard">();
  expectTypeOf(withoutReconcile.track.schema).toEqualTypeOf<"policy_guard">();
  expectTypeOf(withReconcile.track.tenancy).toEqualTypeOf<"instance">();
};

export const reconcilePresence = () => {
  expectTypeOf(withReconcile).toHaveProperty("reconcile");
  expectTypeOf(withoutReconcile).not.toHaveProperty("reconcile");
};
