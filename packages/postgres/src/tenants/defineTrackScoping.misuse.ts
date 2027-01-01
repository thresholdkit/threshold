// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { componentTenancies } from "../tracks/componentDescriptor";
import { defineTrackScoping } from "./defineTrackScoping";

const provider = { getMigrations: async () => ({}) };

export const unknownMember = defineTrackScoping({
  // @ts-expect-error a scoping has no member named owner
  owner: "someone",
  track: { name: "policy_guard", provider, schema: "policy_guard", tenancy: componentTenancies.instance },
  wrapMigrations: (migrations) => migrations
});

export const wrongTenancy = defineTrackScoping({
  track: {
    name: "policy_guard",
    provider,
    schema: "policy_guard",
    // @ts-expect-error a tenancy is instance or scoped
    tenancy: "shared"
  },
  wrapMigrations: (migrations) => migrations
});

// @ts-expect-error wrapMigrations is required
export const missingWrap = defineTrackScoping({
  track: { name: "policy_guard", provider, schema: "policy_guard", tenancy: componentTenancies.instance }
});
