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

export const nestedTypoInTrack = defineTrackScoping({
  track: {
    name: "policy_guard",
    // @ts-expect-error the track member is namedRows, not namedRow
    namedRow: { schema: "policy_guard", tables: {} },
    provider,
    schema: "policy_guard",
    tenancy: componentTenancies.instance
  },
  wrapMigrations: (migrations) => migrations
});

export const nestedWhereNullOnAColumn = defineTrackScoping({
  track: {
    name: "policy_guard",
    namedRows: {
      schema: "policy_guard",
      tables: {
        // @ts-expect-error a column policy has no whereNull: only a flag is limited by one
        cards: [{ column: "id", command: "all", named: "b", type: "uuid", whereNull: "x", writesAlsoMatch: [] }]
      }
    },
    provider,
    schema: "policy_guard",
    tenancy: componentTenancies.instance
  },
  wrapMigrations: (migrations) => migrations
});
