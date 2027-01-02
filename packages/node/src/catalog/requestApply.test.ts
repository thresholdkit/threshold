// How an apply ends, for answers that a real server cannot be made to give. `apps/backend` proves the others.
import type { ApplyRequest } from "@thresholdkit/migration-protocol";

import { describe, expect } from "vite-plus/test";

import { itWithCatalogServer, startCatalogServer } from "./catalogServer.testUtils";
import { requestApply } from "./requestApply";

const key = "thr_secret-key";
const CHECKSUM_LENGTH = 64;
const STREAM = { "Content-Type": "application/x-ndjson" };

const fileOf = (migration: string) => ({
  checksum: "a".repeat(CHECKSUM_LENGTH),
  migration,
  ops: [
    {
      // Not read by the stand-in server.
      hash: "b".repeat(CHECKSUM_LENGTH),
      id: 1,
      op: { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } },
      path: "steps[0]"
    }
  ] satisfies ApplyRequest["files"][number]["ops"]
});

const realRun = {
  dryRun: false,
  expectedHeadVersion: null,
  // Not read by the stand-in server either.
  files: [{ ...fileOf("1_a"), agreement: "c".repeat(CHECKSUM_LENGTH) }]
} as const satisfies ApplyRequest;
const dryRun = {
  dryRun: true,
  expectedHeadVersion: null,
  files: [fileOf("1_a"), fileOf("2_b")]
} satisfies ApplyRequest;

const linesOf = (...lines: ReadonlyArray<object | string>) =>
  lines.map((line) => (typeof line === "string" ? line : `${JSON.stringify(line)}\n`)).join("");

const ready = { headVersion: null, type: "ready" };
const done = { after: 1, before: null, status: "success", type: "done", warnings: [] };
const errorOf = (code: string) => ({ code, detail: "No.", type: "error" });

const streamOf = (...lines: ReadonlyArray<object | string>) => ({ body: linesOf(...lines), headers: STREAM });

const apply = async ({ host, request }: { host: string; request: ApplyRequest }) =>
  requestApply({ request, settings: { host, key, target: null } });

describe("how an apply ends", () => {
  const unknown = { kind: "unknown", ok: false };
  const refused = { kind: "refused", ok: false };

  const cases = [
    {
      answer: streamOf(ready, errorOf("already_exists")),
      dry: { ...refused, code: "already_exists" },
      name: "a refusal of the server",
      real: { ...refused, code: "already_exists" }
    },
    {
      answer: streamOf(ready, errorOf("code_of_a_newer_server")),
      dry: refused,
      name: "a refusal with an unknown code",
      real: refused
    },
    {
      answer: streamOf(ready, errorOf("internal_error")),
      dry: refused,
      name: "an internal error, as the confirmation of a commit can be lost",
      real: unknown
    },
    {
      answer: streamOf(ready),
      dry: { ...refused, message: "The answer of the server ended without a result." },
      name: "a stream that ends without a result",
      real: unknown
    },
    {
      answer: { ...streamOf(ready), isCutOff: true },
      dry: { ...refused, code: "unreachable" },
      name: "a stream that breaks off",
      real: { ...unknown, code: "unreachable" }
    },
    {
      answer: streamOf(ready, { type: "done" }),
      dry: refused,
      name: "a done that cannot be read",
      real: unknown
    },
    {
      answer: { body: "{}" },
      dry: { ...refused, code: "invalid_response" },
      name: "a success without a stream",
      real: { ...unknown, code: "invalid_response" }
    },
    {
      answer: { body: "", isDropped: true },
      dry: refused,
      name: "no response, after the request was sent",
      real: unknown
    },
    {
      answer: { body: JSON.stringify({ code: "forbidden" }), status: 403 },
      dry: { ...refused, code: "forbidden" },
      name: "a refusal before the stream",
      real: { ...refused, code: "forbidden" }
    },
    {
      answer: { body: "", headers: { Location: "/elsewhere" }, status: 302 },
      dry: refused,
      name: "a redirect",
      real: refused
    },
    {
      answer: { body: "no gateway", status: 502 },
      dry: refused,
      name: "a server error, as a proxy may have passed the request on",
      real: unknown
    }
  ] as const;

  itWithCatalogServer.for(cases)("ends a real run: $name", async ({ answer, real }, { server }) => {
    server.answer = answer;

    expect(await apply({ host: server.host, request: realRun })).toMatchObject(real);
  });

  itWithCatalogServer.for(cases)("ends a dry run: $name", async ({ answer, dry }, { server }) => {
    server.answer = answer;

    expect(await apply({ host: server.host, request: dryRun })).toMatchObject(dry);
  });

  itWithCatalogServer("fails as not sent when nothing listens", async () => {
    const { server, stop } = await startCatalogServer();
    await stop();

    expect(await apply({ host: server.host, request: realRun })).toMatchObject({
      kind: "refused",
      message: "The server could not be reached (ECONNREFUSED)."
    });
  });

  itWithCatalogServer("counts a done that a break follows", async ({ server }) => {
    server.answer = { ...streamOf(ready, done), isCutOff: true };

    expect(await apply({ host: server.host, request: realRun })).toMatchObject({ done: [{ after: 1 }], ok: true });
  });

  itWithCatalogServer("skips the lines and the fields of a newer server", async ({ server }) => {
    server.answer = streamOf(ready, { type: "progress" }, "not json\n", { ...done, added: "field" });

    expect(await apply({ host: server.host, request: realRun })).toMatchObject({ done: [{ after: 1 }], ok: true });
  });

  itWithCatalogServer("keeps the files of a dry run that passed before the refused one", async ({ server }) => {
    server.answer = streamOf(done, { ...errorOf("already_exists"), id: 1 });

    expect(await apply({ host: server.host, request: dryRun })).toMatchObject({
      done: [{ after: 1 }],
      kind: "refused",
      step: 1
    });
  });

  itWithCatalogServer("says what an invalid configuration refuses", async ({ server }) => {
    server.answer = streamOf({
      ...errorOf("invalid_configuration"),
      detail: "The operation is not valid",
      issues: [{ code: "invalid_bounds", message: "The min is above the max" }]
    });

    expect(await apply({ host: server.host, request: realRun })).toMatchObject({
      message: "The operation is not valid: The min is above the max"
    });
  });
});
