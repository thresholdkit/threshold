// What the key actions declare and refuse without a database. What they read and write is proven in the integration
// tests.
import { describe, expect, it } from "vite-plus/test";

import type { ActionContext } from "../composition/defineAction";

import { createTestDb } from "../testing/testDb.testUtils";
import { defineKeyActions } from "./keyActions";

const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const ROLE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const TOO_LONG = 101;

const actions = defineKeyActions({ catalog: new Map(), owners: {} });

describe("key actions", () => {
  it("are management, read and security actions, and revoking is open to any caller", () => {
    expect(actions["keys.create"]).toMatchObject({ class: "management", policy: { permission: "keys:manage" } });
    expect(actions["keys.list"]).toMatchObject({ class: "read", policy: { permission: "keys:manage" } });
    expect(actions["keys.revoke"]).toMatchObject({ class: "security", policy: { list: true } });
  });

  const input = { name: "deploy", roleId: ROLE_ID };

  it.each([
    { ...input, name: "" },
    { ...input, name: " deploy" },
    { ...input, name: "d".repeat(TOO_LONG) },
    { ...input, roleId: "viewer" },
    { ...input, expiresAt: "tomorrow" },
    { ...input, expiresAt: "9999-12-31T23:00:00-12:00" },
    { ...input, expiresAt: "0000-01-01T00:00:00Z" },
    { ...input, scopeId: BOARD_ID }
  ])("creates nothing and answers invalid_input for %j", async (invalid) => {
    const context = { db: createTestDb().db } as ActionContext;

    expect(await actions["keys.create"].run({ context, input: invalid })).toStrictEqual({
      code: "invalid_input",
      ok: false
    });
  });
});
