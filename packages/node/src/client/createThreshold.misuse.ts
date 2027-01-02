// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createThreshold } from "./createThreshold";

const th = createThreshold({ structure: { grants: { sso: { type: "boolean" } }, version: 1 } });

export const unknownGrant = () =>
  // @ts-expect-error the structure has no grant of this name
  th.grant("unknown");

export const inheritedName = () =>
  // @ts-expect-error a member of every object is not a grant
  th.grant("constructor");

export const unknownType = () =>
  createThreshold({
    structure: {
      grants: {
        // @ts-expect-error a grant is a boolean, a number, an enum or an enum set
        sso: { type: "text" }
      },
      version: 1
    }
  });

export const numberWithoutValueType = () =>
  createThreshold({
    structure: {
      grants: {
        // @ts-expect-error a number says whether it is an integer or a decimal
        "history-days": { max: null, min: null, type: "number" }
      },
      version: 1
    }
  });
