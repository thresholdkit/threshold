import { expectTypeOf } from "vite-plus/test";

import { componentTenancies } from "../tracks/componentDescriptor";
import { defineTrackScoping } from "./defineTrackScoping";

const provider = { getMigrations: async () => ({}) };

const policyGuard = defineTrackScoping({
  track: { name: "policy_guard", provider, schema: "policy_guard", tenancy: componentTenancies.instance },
  wrapMigrations: (migrations) => migrations
});

export const exactNames = () => {
  expectTypeOf(policyGuard.track.name).toEqualTypeOf<"policy_guard">();
  expectTypeOf(policyGuard.track.schema).toEqualTypeOf<"policy_guard">();
  expectTypeOf(policyGuard.track.tenancy).toEqualTypeOf<"instance">();
};
