import { createCommands } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineOwnerStore } from "../ownership/defineOwnerStore";
import { defineRouter } from "../routing/defineRouter";
import { defineStructure } from "../structure/defineStructure";
import { defineTenancy } from "../tenancy/defineTenancy";
import { separationOf } from "../testing/separation.testUtils";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { defineThresholdModule } from "./defineThresholdModule";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();
const lookalikeSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Lookalike">();
const regionSchema = z.strictObject({ regionId: z.uuid(), workspaceId: z.uuid() }).readonly().brand<"Region">();

export const noTenancy = defineTenancy({ schema: z.null() });
export const workspaceTenancy = defineTenancy({
  schema: workspaceSchema,
  separatedBy: separationOf({ fields: { workspaceId: true } })
});
export const lookalikeTenancy = defineTenancy({
  schema: lookalikeSchema,
  separatedBy: separationOf({ fields: { workspaceId: true } })
});
export const regionTenancy = defineTenancy({
  schema: regionSchema,
  separatedBy: separationOf({ fields: { regionId: true, workspaceId: true } })
});

export const workspaces = defineStructure({
  membershipKind: "instance",
  resolve: async ({ scope }) => {
    if (scope.kind === "instance") {
      return ok({ resolution: { chain: [scope], target: { kind: "instance" } } });
    }

    // Stands in for reading the stored id: a database returns a UUID in lower case, whatever the request sent.
    const tenant = workspaceSchema.safeParse({ workspaceId: scope.id.toLowerCase() });

    return tenant.success
      ? ok({
          resolution: {
            chain: [{ id: tenant.data.workspaceId, kind: scope.kind }, { kind: "instance" }],
            target: { kind: "tenant", tenant: tenant.data }
          }
        })
      : nook({ code: "scope_unavailable" });
  },
  scopeKinds: ["instance", "workspace"]
});

// A region id is `<workspace id>/<region id>`: the region's tenant needs both ids.
export const regions = defineStructure({
  membershipKind: "region",
  resolve: async ({ scope }) => {
    if (scope.kind === "instance") {
      return ok({ resolution: { chain: [scope], target: { kind: "instance" } } });
    }

    const [workspaceId, regionId] = scope.id.split("/");
    const tenant = regionSchema.safeParse({ regionId, workspaceId });

    return tenant.success
      ? ok({
          resolution: { chain: [scope, { kind: "instance" }], target: { kind: "tenant", tenant: tenant.data } }
        })
      : nook({ code: "scope_unavailable" });
  },
  scopeKinds: ["instance", "region", "workspace"]
});

export const ownerStore = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async () => []
});

export const createWorkspace = defineAction({
  class: "management",
  input: z.object({ name: z.string() }),
  output: z.object({ id: z.string() }),
  policy: { permission: "workspaces:create" },
  run: async ({ context, input }) => ok({ output: { id: `${input.name}-${context.principal}` } }),
  summary: "A test action."
});

export const listPages = defineAction({
  class: "read",
  input: z.object({ page: z.number() }),
  output: z.array(z.string()),
  policy: { list: true },
  run: async ({ input }) => ok({ output: [String(input.page)] }),
  summary: "A test action."
});

const workspaceActions = defineActions({
  actions: { create: createWorkspace, list: listPages },
  commands: createCommands("workspaces", ["create", "list"])
});

const pageQuery = z.object({ page: z.coerce.number() });

export const workspaceModule = defineThresholdModule({
  actions: workspaceActions,
  name: "workspaces",
  owners: { workspace: ownerStore },
  permissions: { "workspaces:create": ["instance"] },
  router: defineRouter((router) =>
    router.post("/", workspaceActions.create).get("/all", workspaceActions.list, { query: pageQuery })
  ),
  scopeKinds: ["instance", "workspace"]
});

export const regionModule = defineThresholdModule({
  name: "regions",
  owners: { region: ownerStore, workspace: ownerStore },
  scopeKinds: ["instance", "region", "workspace"]
});

export const quotaModule = defineThresholdModule({
  admission: async () => ok({ notices: [] }),
  bootCheck: async () => ok({ warnings: [] }),
  name: "quota",
  scopeKinds: ["instance"]
});
