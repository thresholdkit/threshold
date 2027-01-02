// A grant migration over HTTP against PostgreSQL: what the stream says of it, and who reads or changes the catalog.
import type { ApplyCommand } from "@thresholdkit/engine";

import { describe, expect } from "vite-plus/test";
import { z } from "zod";

import { type ApiClient, itWithApi, linesOf } from "./apiClient.testUtils";
import { applyRequest } from "./runtime.testUtils";

const statuses = { badRequest: 400, forbidden: 403, ok: 200 } as const;

const [file] = applyRequest.files;

const roleSchema = z.object({ id: z.string(), name: z.string() });
const rolesSchema = z.object({ roles: roleSchema.array() });

const requestOf = (op: unknown) => ({ ...applyRequest, files: [{ ...file, ops: [{ id: 1, op, path: "grant:x" }] }] });

const createHistoryDays = {
  definition: "grant",
  description: "How far back the history goes",
  key: "history-days",
  op: "create",
  spec: { max: 90, type: "number", valueType: "integer" }
} as const satisfies ApplyCommand["request"]["files"][number]["ops"][number]["op"];

const startCatalogClient = ({ send }: ApiClient) => {
  const apply = ({ key, op }: { key?: string; op: unknown }) =>
    send({ body: requestOf(op), key, method: "POST", path: "/threshold/v1/catalog/apply" });
  const read = async (key?: string) => {
    const response = await send({ key, path: "/threshold/v1/catalog" });

    return response.json();
  };

  return { apply, read };
};

const storedCatalog = {
  grants: { "history-days": { max: 90, min: null, type: "number", valueType: "integer" } },
  limits: {},
  namespaces: {},
  plans: {},
  version: 1
};

describe("grant migrations over HTTP", () => {
  itWithApi("streams ready, result and done for a create, and the catalog reads the grant", async ({ api }) => {
    const client = startCatalogClient(api);

    const response = await client.apply({ op: createHistoryDays });

    expect(response.status).toBe(statuses.ok);
    expect(linesOf(await response.text())).toMatchObject([
      { headVersion: null, type: "ready" },
      { id: 1, type: "result", warnings: [] },
      { after: 1, status: "success", type: "done" }
    ]);
    expect(await client.read()).toStrictEqual(storedCatalog);
  });

  itWithApi("streams the code, id and issues of a refused operation", async ({ api }) => {
    const client = startCatalogClient(api);

    const response = await client.apply({ op: { ...createHistoryDays, key: "a" } });

    expect(linesOf(await response.text())).toStrictEqual([
      { headVersion: null, type: "ready" },
      {
        code: "invalid_configuration",
        detail: 'The grant "a" is not valid',
        id: 1,
        issues: [
          {
            code: "invalid_key",
            message: '"a" is not a valid grant key: use 2 to 100 letters, digits and . _ : -',
            opId: 1,
            params: { key: "a" },
            path: [{ key: "a", kind: "grant" }]
          }
        ],
        type: "error"
      }
    ]);
    expect(await client.read()).toMatchObject({ grants: {}, version: null });
  });

  itWithApi("lets a viewer key read the grants but not apply", async ({ api }) => {
    const client = startCatalogClient(api);
    const applied = await client.apply({ op: createHistoryDays });
    await applied.text();
    const listed = await api.send({ path: "/threshold/v1/roles" });
    const { roles } = rolesSchema.parse(await listed.json());
    const viewer = await api.createKey(roles.find(({ name }) => name === "viewer")?.id ?? "");

    expect(await client.read(viewer.key)).toStrictEqual(storedCatalog);

    const refused = await client.apply({ key: viewer.key, op: { ...createHistoryDays, key: "sso" } });

    expect(refused.status).toBe(statuses.forbidden);
    expect(await refused.json()).toMatchObject({ code: "forbidden" });
    expect(await client.read()).toStrictEqual(storedCatalog);
  });

  itWithApi.for(["limit", "namespace", "plan"])(
    "refuses a %s operation as invalid input",
    async (definition, { api }) => {
      const client = startCatalogClient(api);

      const response = await client.apply({ op: { definition, key: "seats", op: "create" } });

      expect(response.status).toBe(statuses.badRequest);
      expect(await response.json()).toMatchObject({ code: "invalid_input" });
    }
  );
});
