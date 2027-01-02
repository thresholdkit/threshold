import { applyRequestSchema } from "@thresholdkit/migration-protocol";
import { describe, expect, it } from "vite-plus/test";

import { defineMigration, type EmptyCatalog, type MigrationRunner } from "../migration";

const CHECKSUM_LENGTH = 64;

// What a request with these operations carries: the text that is sent, read as the server reads it.
const sentOps = (ops: ReadonlyArray<unknown>) => {
  const request = {
    dryRun: false,
    expectedHeadVersion: null,
    files: [
      {
        agreement: "a".repeat(CHECKSUM_LENGTH),
        checksum: "a".repeat(CHECKSUM_LENGTH),
        migration: "1795600000000_initial",
        ops: ops.map((op, index) => ({ hash: "a".repeat(CHECKSUM_LENGTH), id: index + 1, op, path: "" }))
      }
    ]
  };

  const body = JSON.stringify(request);

  return applyRequestSchema.parse(JSON.parse(body)).files[0].ops.map(({ op }) => op);
};

describe("defineMigration", () => {
  it("records each step as one operation that the server takes, in order", () => {
    const initial = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
      t
        .step((t) => t.grants.create("sso", { description: "Single sign-on", type: "boolean" }))
        .step((t) => t.grants.create("history-days", { max: 365, min: 1, type: "number", valueType: "integer" }))
        .step((t) => t.grants.create("storage", { type: "number", valueType: "decimal" }))
        .step((t) => t.grants.create("tier", { options: ["standard", "priority"], type: "enum" }))
        .step((t) => t.grants.create("models", { options: ["gpt", "claude"], type: "enumSet" }))
        .step((t) => t.grants.rename("history-days", "retention-days"))
    );

    expect(sentOps(initial.build())).toMatchInlineSnapshot(`
      [
        {
          "definition": "grant",
          "description": "Single sign-on",
          "key": "sso",
          "op": "create",
          "spec": {
            "type": "boolean",
          },
        },
        {
          "definition": "grant",
          "key": "history-days",
          "op": "create",
          "spec": {
            "max": 365,
            "min": 1,
            "type": "number",
            "valueType": "integer",
          },
        },
        {
          "definition": "grant",
          "key": "storage",
          "op": "create",
          "spec": {
            "type": "number",
            "valueType": "decimal",
          },
        },
        {
          "definition": "grant",
          "key": "tier",
          "op": "create",
          "spec": {
            "options": [
              "standard",
              "priority",
            ],
            "type": "enum",
          },
        },
        {
          "definition": "grant",
          "key": "models",
          "op": "create",
          "spec": {
            "options": [
              "gpt",
              "claude",
            ],
            "type": "enumSet",
          },
        },
        {
          "definition": "grant",
          "from": "history-days",
          "op": "rename",
          "to": "retention-days",
        },
      ]
    `);
  });

  it("has no operations without steps", () => {
    expect(defineMigration((t: MigrationRunner<EmptyCatalog>) => t).build()).toStrictEqual([]);
  });

  it("leaves the steps before a branch of the chain as they are", () => {
    const branched = defineMigration((t: MigrationRunner<EmptyCatalog>) => {
      const start = t.step((t) => t.grants.create("sso", { type: "boolean" }));
      start.step((t) => t.grants.create("dropped", { type: "boolean" }));

      return start.step((t) => t.grants.create("kept", { type: "boolean" }));
    });

    expect(branched.build()).toMatchObject([{ key: "sso" }, { key: "kept" }]);
  });

  it("gives the same operations each time it is built", () => {
    const initial = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
      t.step((t) => t.grants.create("sso", { type: "boolean" }))
    );

    const first = initial.build();
    const firstCopy = structuredClone(first);

    expect(initial.build()).toStrictEqual(firstCopy);
  });
});
