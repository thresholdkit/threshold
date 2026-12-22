import { expect, it } from "vite-plus/test";

import { commandPolicies } from "./commandPolicies";

it("asks for catalog:migrate to apply and catalog:read to look", () => {
  expect(commandPolicies).toStrictEqual({
    "catalog.apply": { class: "operation", policy: { permission: "catalog:migrate" } },
    "catalog.ledger": { class: "operation", policy: { permission: "catalog:read" } },
    "catalog.read": { class: "operation", policy: { permission: "catalog:read" } }
  });
});
