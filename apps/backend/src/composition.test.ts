import { describe, expect, it } from "vite-plus/test";

import { composition } from "./composition";

describe("the composition", () => {
  // These are public: a change here changes the app's API.
  it("has the routes of the gateway's own actions and no others", () => {
    expect(composition.routes.map(({ action, method, path }) => `${method} ${path} ${action.name}`)).toStrictEqual([
      `GET /v1/bindings ${composition.access.bindings.list.name}`,
      `POST /v1/bindings ${composition.access.bindings.grant.name}`,
      `DELETE /v1/bindings/:bindingId ${composition.access.bindings.revoke.name}`,
      `GET /v1/keys ${composition.access.keys.list.name}`,
      `POST /v1/keys ${composition.access.keys.create.name}`,
      `POST /v1/keys/revoke ${composition.access.keys.revoke.name}`,
      `POST /v1/ownership/transfer ${composition.access.ownership.transfer.name}`,
      `GET /v1/roles ${composition.access.roles.list.name}`,
      `POST /v1/roles ${composition.access.roles.create.name}`,
      `DELETE /v1/roles/:roleId ${composition.access.roles.delete.name}`
    ]);
  });
});
