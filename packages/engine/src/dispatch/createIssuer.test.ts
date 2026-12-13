import { describe, expect, it } from "vite-plus/test";

import type { Authorized } from "../engine";
import type { ApplyCommand, EngineCommand } from "../engineCommand";

import { createIssuer } from "./createIssuer";

type Ref = { projectId: string };
type ReadCommand = Extract<EngineCommand, { type: "catalog.read" }>;

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const REF = { projectId: "project" } satisfies Ref;
const OTHER_REF = { projectId: "other" } satisfies Ref;

// A factory, because issuing freezes the call in place.
const applyCall = (): Authorized<ApplyCommand, Ref> => ({
  actor: "actor",
  command: {
    request: {
      dryRun: false,
      expectedHeadVersion: null,
      files: [
        {
          checksum: CHECKSUM,
          migration: "init",
          ops: [{ id: 1, op: { definition: "plan", op: "create" }, path: "plans/free" }]
        }
      ]
    },
    type: "catalog.apply"
  },
  requestId: "request",
  tenant: REF
});

const readCall = (): Authorized<ReadCommand, Ref> => ({
  actor: "actor",
  command: { type: "catalog.read", version: null },
  requestId: "request",
  tenant: REF
});

describe("createIssuer", () => {
  it("issue returns a deeply frozen call", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(Object.isFrozen(issued)).toBe(true);
    expect(Object.isFrozen(issued.command)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files[0].ops[0]?.op)).toBe(true);
    expect(Object.isFrozen(issued.tenant)).toBe(true);
  });

  it("mutating an issued apply call throws TypeError", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(() => {
      issued.command.request.expectedHeadVersion = 3;
    }).toThrow(TypeError);
    expect(() => {
      issued.command.request.files[0].ops.push({ id: 2, op: { definition: "plan", op: "create" }, path: "plans/pro" });
    }).toThrow(TypeError);
  });

  it("mutating an issued read call throws TypeError", () => {
    const issued = createIssuer<Ref>().issue(readCall());

    expect(() => {
      issued.command.version = 2;
    }).toThrow(TypeError);
  });

  it("isIssued is true only for the issued object", () => {
    const issuer = createIssuer<Ref>();
    const issued = issuer.issue(applyCall());

    expect(issuer.isIssued(issued)).toBe(true);
    expect(issuer.isIssued({ ...issued })).toBe(false);
    expect(issuer.isIssued(structuredClone(issued))).toBe(false);
    expect(issuer.isIssued(Object.freeze({ ...issued }))).toBe(false);
    expect(issuer.isIssued({ ...issued, tenant: OTHER_REF })).toBe(false);
  });

  it("a call issued by one issuer is not issued for another", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(createIssuer<Ref>().isIssued(issued)).toBe(false);
  });
});
