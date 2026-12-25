import { MAX_MIGRATION_NAME_LENGTH } from "@thresholdkit/domain";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { Op } from "./ops";

import { applyMessageSchema, applyRequestSchema, type ApplyRequest } from "./apply";

const CHECKSUM_LENGTH = 64;
const DRY_RUN_FILE_COUNT = 3;
const DRY_RUN_HEAD_VERSION = 4;

const grantOp = { definition: "grant", key: "sso", op: "create" } satisfies Op;

const realRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      checksum: "b".repeat(CHECKSUM_LENGTH),
      migration: "1796855800165_init",
      ops: [{ id: 1, op: grantOp, path: "grant:sso" }]
    }
  ]
} satisfies ApplyRequest;

const withOps = (ops: ApplyRequest["files"][number]["ops"]) => ({
  ...realRequest,
  files: [{ ...realRequest.files[0], ops }]
});

describe("applyRequestSchema", () => {
  it("round-trips a real run with one file", () => {
    expect(applyRequestSchema.parse(realRequest)).toStrictEqual(realRequest);
  });

  it("round-trips a dry run with three files and expectedHeadVersion 4", () => {
    const request = {
      dryRun: true,
      expectedHeadVersion: DRY_RUN_HEAD_VERSION,
      files: Array.from({ length: DRY_RUN_FILE_COUNT }, (_, index) => ({
        checksum: "b".repeat(CHECKSUM_LENGTH),
        migration: `179685580016${index}_init`,
        ops: [{ id: 1, op: grantOp, path: "grant:sso" }]
      }))
    };

    expect(applyRequestSchema.parse(request)).toStrictEqual(request);
  });

  it("rejects a real run with two files", () => {
    const twoFiles = { ...realRequest, files: [...realRequest.files, ...realRequest.files] };

    expect(applyRequestSchema.safeParse(twoFiles).success).toBe(false);
  });

  it("rejects a real run with zero files", () => {
    expect(applyRequestSchema.safeParse({ ...realRequest, files: [] }).success).toBe(false);
  });

  it("rejects a dry run with zero files", () => {
    expect(applyRequestSchema.safeParse({ dryRun: true, expectedHeadVersion: null, files: [] }).success).toBe(false);
  });

  it("accepts op ids 1..n in order", () => {
    const request = withOps([
      { id: 1, op: grantOp, path: "grant:sso" },
      { id: 2, op: grantOp, path: "grant:sso" },
      { id: 3, op: grantOp, path: "grant:sso" }
    ]);

    expect(applyRequestSchema.parse(request)).toStrictEqual(request);
  });

  it("rejects op ids out of order at the offending op's id path", () => {
    const result = applyRequestSchema.safeParse(
      withOps([
        { id: 2, op: grantOp, path: "grant:sso" },
        { id: 1, op: grantOp, path: "grant:sso" }
      ])
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "ops", 0, "id"]]);
  });

  it("rejects a gap in op ids at the op's id path", () => {
    const result = applyRequestSchema.safeParse(
      withOps([
        { id: 1, op: grantOp, path: "grant:sso" },
        { id: 3, op: grantOp, path: "grant:sso" }
      ])
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "ops", 1, "id"]]);
  });

  it("rejects a duplicate op id at the duplicate's id path", () => {
    const result = applyRequestSchema.safeParse(
      withOps([
        { id: 1, op: grantOp, path: "grant:sso" },
        { id: 1, op: grantOp, path: "grant:sso" }
      ])
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "ops", 1, "id"]]);
  });

  it("rejects op ids starting at 0", () => {
    expect(applyRequestSchema.safeParse(withOps([{ id: 0, op: grantOp, path: "grant:sso" }])).success).toBe(false);
  });

  it("rejects a migration name over 255 chars", () => {
    const longName = {
      ...realRequest,
      files: [{ ...realRequest.files[0], migration: "a".repeat(MAX_MIGRATION_NAME_LENGTH + 1) }]
    };

    expect(applyRequestSchema.safeParse(longName).success).toBe(false);
  });

  it.each([
    ["a NUL character", "1796855800165_\u0000init"],
    ["the first half of a surrogate pair", "1796855800165_\ud800init"],
    ["the second half of a surrogate pair", "1796855800165_init\udc00"],
    ["a surrogate pair in the wrong order", "1796855800165_\udc00\ud800"]
  ])("rejects a migration name with %s, which PostgreSQL cannot store", (_case, migration) => {
    const result = applyRequestSchema.safeParse({ ...realRequest, files: [{ ...realRequest.files[0], migration }] });

    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "migration"]]);
  });

  it("accepts a migration name with letters of any script, digits and emoji", () => {
    const named = { ...realRequest, files: [{ ...realRequest.files[0], migration: "1796855800165_Überプラン_2 🚀" }] };

    expect(applyRequestSchema.parse(named)).toStrictEqual(named);
  });

  it("rejects a file checksum that is not 64 lowercase hex chars", () => {
    const badChecksum = { ...realRequest, files: [{ ...realRequest.files[0], checksum: "B".repeat(CHECKSUM_LENGTH) }] };

    expect(applyRequestSchema.safeParse(badChecksum).success).toBe(false);
  });

  it("rejects an unknown top-level key", () => {
    expect(applyRequestSchema.safeParse({ ...realRequest, extra: true }).success).toBe(false);
  });

  it("rejects an op with definition role", () => {
    const roleOp = {
      ...realRequest,
      files: [{ ...realRequest.files[0], ops: [{ op: { definition: "role", op: "create" }, path: "role:x" }] }]
    };

    expect(applyRequestSchema.safeParse(roleOp).success).toBe(false);
  });

  it("types the request as the expected shape", () => {
    expectTypeOf<ApplyRequest>().toExtend<{
      dryRun: boolean;
      expectedHeadVersion: number | null;
      files: readonly { migration: string; checksum: string; ops: readonly { id: number; op: Op; path: string }[] }[];
    }>();
  });
});

describe("applyMessageSchema", () => {
  it("round-trips ready", () => {
    const message = { headVersion: null, type: "ready" };

    expect(applyMessageSchema.parse(message)).toStrictEqual(message);
  });

  it("round-trips result", () => {
    const message = { id: 1, type: "result", warnings: [] };

    expect(applyMessageSchema.parse(message)).toStrictEqual(message);
  });

  it("round-trips error with id, issues and path", () => {
    const message = {
      code: "headMismatch",
      detail: "Expected head 2, found 3.",
      id: 2,
      issues: [
        {
          code: "grant.exists",
          message: "Grant exists.",
          opId: 2,
          params: { key: "sso" },
          path: [{ key: "sso", kind: "grant" }]
        }
      ],
      path: [{ key: "sso", kind: "grant" }],
      type: "error"
    };

    expect(applyMessageSchema.parse(message)).toStrictEqual(message);
  });

  it("round-trips done", () => {
    const message = {
      after: 1,
      before: null,
      report: { durationMs: 12, ops: 1 },
      status: "success",
      type: "done",
      warnings: []
    };

    expect(applyMessageSchema.parse(message)).toStrictEqual(message);
  });

  it("rejects pong", () => {
    expect(applyMessageSchema.safeParse({ type: "pong" }).success).toBe(false);
  });

  it("rejects code protocolError", () => {
    expect(applyMessageSchema.safeParse({ code: "protocolError", detail: "x", type: "error" }).success).toBe(false);
  });

  it("accepts every error code", () => {
    const codes = [
      "alreadyApplied",
      "alreadyExists",
      "checksumMismatch",
      "headMismatch",
      "inProgress",
      "internalError",
      "invalidConfiguration",
      "outOfOrder",
      "sessionTimeout",
      "unauthorized",
      "unknownReference"
    ];

    for (const code of codes) {
      expect(applyMessageSchema.safeParse({ code, detail: "x", type: "error" }).success).toBe(true);
    }
  });
});
