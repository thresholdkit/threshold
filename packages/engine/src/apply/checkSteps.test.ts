import { hashValue, type Op } from "@thresholdkit/migration-protocol";
import { describe, expect, it } from "vite-plus/test";

import { checkSteps } from "./checkSteps";

const tier = {
  definition: "grant",
  key: "tier",
  op: "create",
  spec: { options: ["standard", "priority"], type: "enum" }
} satisfies Op;
const sso = { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } } satisfies Op;

const entryOf = async ({ id, op, sent = op }: { id: number; op: Op; sent?: Op }) => ({
  hash: await hashValue(op),
  id,
  op: sent,
  path: `steps[${id - 1}]`
});

const check = async (...entries: ReadonlyArray<ReturnType<typeof entryOf>>) =>
  checkSteps({ file: { ops: await Promise.all(entries) } });

describe("checkSteps", () => {
  it("accepts the operations that have their hashes, and answers those", async () => {
    expect(await check(entryOf({ id: 1, op: sso }), entryOf({ id: 2, op: tier }))).toStrictEqual({
      hashes: [await hashValue(sso), await hashValue(tier)],
      ok: true
    });
  });

  it("accepts a file without operations", async () => {
    expect(await check()).toStrictEqual({ hashes: [], ok: true });
  });

  it("names the first step that does not match its hash", async () => {
    const output = await check(
      entryOf({ id: 1, op: sso }),
      entryOf({ id: 2, op: tier, sent: { ...tier, key: "tiers" } }),
      entryOf({ id: 3, op: sso, sent: { ...sso, key: "audit" } })
    );

    expect(output).toStrictEqual({
      code: "step_mismatch",
      detail: "Step 2 does not match its hash",
      id: 2,
      ok: false
    });
  });

  // The catalog stores the options in this order, so another order is another operation.
  it("refuses options in another order", async () => {
    const sent = { ...tier, spec: { options: ["priority", "standard"], type: "enum" } } satisfies Op;

    expect(await check(entryOf({ id: 1, op: tier, sent }))).toMatchObject({ code: "step_mismatch", id: 1 });
  });
});
