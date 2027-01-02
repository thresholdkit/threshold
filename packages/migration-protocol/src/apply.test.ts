import { MAX_MIGRATION_NAME_LENGTH } from "@thresholdkit/domain";
import { describe, expect, it } from "vite-plus/test";

import type { Op } from "./ops";

import { applyMessageSchema, applyRequestSchema, type ApplyRequest } from "./apply";

const CHECKSUM_LENGTH = 64;
const DRY_RUN_FILE_COUNT = 3;
const DRY_RUN_HEAD_VERSION = 4;
const GAP_ID = 3;
// The schema checks its shape only, so it is not that of the operation.
const HASH = "a".repeat(CHECKSUM_LENGTH);

const grantOp = { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } } satisfies Op;

const realRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      agreement: HASH,
      checksum: "b".repeat(CHECKSUM_LENGTH),
      migration: "1796855800165_init",
      ops: [{ hash: HASH, id: 1, op: grantOp, path: "grant:sso" }]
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
        ops: [{ hash: HASH, id: 1, op: grantOp, path: "grant:sso" }]
      }))
    };

    expect(applyRequestSchema.parse(request)).toStrictEqual(request);
  });

  it("rejects a real run whose file has no agreement", () => {
    const [{ agreement: _agreement, ...file }] = realRequest.files;
    const result = applyRequestSchema.safeParse({ ...realRequest, files: [file] });

    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "agreement"]]);
  });

  it("rejects a dry run whose file has an agreement", () => {
    expect(applyRequestSchema.safeParse({ ...realRequest, dryRun: true }).success).toBe(false);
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
      { hash: HASH, id: 1, op: grantOp, path: "grant:sso" },
      { hash: HASH, id: 2, op: grantOp, path: "grant:sso" },
      { hash: HASH, id: 3, op: grantOp, path: "grant:sso" }
    ]);

    expect(applyRequestSchema.parse(request)).toStrictEqual(request);
  });

  it.each([
    { ids: [2, 1], index: 0, what: "out of order" },
    { ids: [1, GAP_ID], index: 1, what: "with a gap" },
    { ids: [1, 1], index: 1, what: "with a duplicate" }
  ])("rejects op ids $what at the first offending id", ({ ids, index }) => {
    const result = applyRequestSchema.safeParse(
      withOps(ids.map((id) => ({ hash: HASH, id, op: grantOp, path: "grant:sso" })))
    );

    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([["files", 0, "ops", index, "id"]]);
  });

  it("rejects op ids starting at 0", () => {
    expect(applyRequestSchema.safeParse(withOps([{ hash: HASH, id: 0, op: grantOp, path: "grant:sso" }])).success).toBe(
      false
    );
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

  it.each([
    { hash: undefined, what: "no hash" },
    { hash: "A".repeat(CHECKSUM_LENGTH), what: "a hash that is not lowercase hex" }
  ])("rejects an op with $what", ({ hash }) => {
    const request = {
      ...realRequest,
      files: [{ ...realRequest.files[0], ops: [{ hash, id: 1, op: grantOp, path: "grant:sso" }] }]
    };

    expect(applyRequestSchema.safeParse(request).error?.issues.map((issue) => issue.path)).toStrictEqual([
      ["files", 0, "ops", 0, "hash"]
    ]);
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
});

describe("applyMessageSchema", () => {
  it.each([
    { message: { headVersion: null, type: "ready" }, type: "ready" },
    { message: { id: 1, type: "result", warnings: [] }, type: "result" },
    {
      message: {
        code: "head_mismatch",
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
      },
      type: "error"
    },
    {
      message: {
        after: 1,
        agreement: HASH,
        before: null,
        report: { durationMs: 12, ops: 1 },
        status: "success",
        type: "done",
        warnings: []
      },
      type: "done"
    }
  ])("round-trips $type", ({ message }) => {
    expect(applyMessageSchema.parse(message)).toStrictEqual(message);
  });

  it.each([
    { message: { type: "pong" }, what: "an unknown type" },
    { message: { code: "protocolError", detail: "x", type: "error" }, what: "an unknown error code" }
  ])("rejects a message with $what", ({ message }) => {
    expect(applyMessageSchema.safeParse(message).success).toBe(false);
  });

  it("accepts every error code", () => {
    const codes = [
      "already_applied",
      "already_exists",
      "checksum_mismatch",
      "head_mismatch",
      "in_progress",
      "internal_error",
      "invalid_configuration",
      "out_of_order",
      "session_timeout",
      "unauthorized",
      "unknown_reference"
    ];

    for (const code of codes) {
      expect(applyMessageSchema.safeParse({ code, detail: "x", type: "error" }).success).toBe(true);
    }
  });
});
