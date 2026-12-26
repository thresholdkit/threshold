import { describe, expect, it } from "vite-plus/test";

import { documentedSchemaProblems, schemaSides } from "../routing/documentedSchema.testUtils";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";
import { defineOwnershipActions } from "./ownershipActions";
import { defineRoleActions } from "./roleActions";

// Only the schemas are read, so nothing that an action would use at run time is filled in.
const catalog = new Map();
const kinds = { membershipKind: INSTANCE_KIND, scopeKinds: [INSTANCE_KIND] };

describe("the gateway's own actions", () => {
  it("have schemas that an API document can show, examples included", () => {
    const actions = [
      defineBindingActions({ catalog }),
      defineKeyActions({ ...kinds, catalog, owners: {} }),
      defineOwnershipActions({ ...kinds, owners: {} }),
      defineRoleActions({ ...kinds, catalog })
    ].flatMap((set) => Object.values(set));

    expect(
      actions.flatMap(({ input, name, output }) =>
        [
          ...documentedSchemaProblems({ schema: input, side: schemaSides.request }),
          ...documentedSchemaProblems({ schema: output, side: schemaSides.answer })
        ].map((reason) => `${name}: ${reason}`)
      )
    ).toStrictEqual([]);
  });
});
