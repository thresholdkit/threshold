// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createThreshold } from "../client/createThreshold";
import { defineStructure } from "./defineStructure";

const th = createThreshold({
  host: "http://localhost:3000",
  key: "key",
  structure: defineStructure({ grants: { 123: { type: "boolean" }, sso: { type: "boolean" } }, version: null })
});

export const unknownGrant = () =>
  // @ts-expect-error the structure has no grant of this name
  th.grant("ssso");

export const unknownNumber = () =>
  // @ts-expect-error the structure has no grant of this name
  th.grant("124");

export const unknownType = () =>
  defineStructure({
    grants: {
      // @ts-expect-error a grant is a boolean, a number, an enum or an enum set
      sso: { type: "text" }
    },
    version: null
  });

export const withoutVersion = () =>
  // @ts-expect-error a structure says which version of the catalog it is of
  defineStructure({ grants: { sso: { type: "boolean" } } });
