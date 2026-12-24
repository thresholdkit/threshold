// What the binding actions refuse without a database. What they read and write is proven in the integration tests.
import { describe, expect, it } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";

import { createKeySubject } from "../identity/subject";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineBindingActions } from "./bindingActions";

const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const ROLE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";

const actions = defineBindingActions({ catalog: new Map() });

describe("bindings.grant", () => {
  const input = { roleId: ROLE_ID, subject: createKeySubject("0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05") };

  it.each([
    { ...input, subject: createKeySubject("abc") },
    { ...input, roleId: "viewer" },
    { ...input, scopeId: BOARD_ID },
    { ...input, scopeKind: "instance" }
  ])("answers invalid_input for %j", async (invalid) => {
    const context = { db: createTestDb().db } as ActionContext;

    expect(await actions["bindings.grant"].run({ context, input: invalid })).toStrictEqual({
      code: "invalid_input",
      ok: false
    });
  });
});
