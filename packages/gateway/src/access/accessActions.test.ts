// Who may run each of the gateway's own actions, and which of them an admission check may refuse: a `security` action
// takes access away, so no subscription state ever blocks it.
import { describe, expect, it } from "vite-plus/test";

import { defineAccessActions } from "./accessActions";

const actions = defineAccessActions({
  catalog: new Map(),
  membershipKind: "workspace",
  owners: {},
  scopeKinds: ["instance", "workspace"]
});

describe("the access actions", () => {
  it("declare who may run each, and which ones an admission check may refuse", () => {
    const declared = Object.fromEntries(
      Object.values(actions)
        .flatMap((set) => Object.values(set))
        .map((action) => [action.name, { class: action.class, policy: action.policy }])
    );

    expect(declared).toStrictEqual({
      "bindings.grant": { class: "management", policy: { permission: "bindings:manage" } },
      "bindings.list": { class: "read", policy: { permission: "bindings:manage" } },
      "bindings.revoke": { class: "security", policy: { permission: "bindings:manage" } },
      "keys.create": { class: "management", policy: { permission: "keys:manage" } },
      "keys.list": { class: "read", policy: { permission: "keys:manage" } },
      "keys.revoke": { class: "security", policy: { list: true } },
      "ownership.transfer": { class: "security", policy: { owner: true } },
      "roles.create": { class: "management", policy: { permission: "roles:manage" } },
      "roles.delete": { class: "management", policy: { permission: "roles:manage" } },
      "roles.list": { class: "read", policy: { list: true } }
    });
  });
});
