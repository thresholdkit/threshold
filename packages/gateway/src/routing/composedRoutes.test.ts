import { expect, it } from "vite-plus/test";

import { noTenancy } from "../composition/composition.testUtils";
import { createRouter } from "../composition/createRouter";
import { defineComposition } from "../composition/defineComposition";
import { defineModule } from "../composition/defineModule";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { instanceOnly } from "../structure/instanceOnly";
import { boardActions, pageActions } from "./createRouter.testUtils";

const pages = defineModule({
  actions: pageActions,
  name: "pages",
  router: createRouter((router) =>
    router.post("/", pageActions.create).get("/", pageActions.list, { input: () => ({ page: 1 }) })
  ),
  scopeKinds: [INSTANCE_KIND]
});
const boards = defineModule({
  actions: boardActions,
  name: "boards",
  router: createRouter((router) => router.post("/", boardActions.create)),
  scopeKinds: [INSTANCE_KIND]
});
const bare = defineModule({ name: "bare", scopeKinds: [INSTANCE_KIND] });
const { rootApi, router } = defineComposition({
  modules: [pages, bare, boards],
  structure: instanceOnly,
  tenancy: noTenancy
});

it("lists the root API, then each module's routes under its name, also when two have the same inner paths", () => {
  expect(router.getRoutes().map(({ method, path }) => `${method} ${path}`)).toStrictEqual([
    ...rootApi.getRoutes().map(({ method, path }) => `${method} ${path}`),
    "POST /v1/pages",
    "GET /v1/pages",
    "POST /v1/boards"
  ]);
});
