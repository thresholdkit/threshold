import { hashValue, type Op } from "@thresholdkit/migration-protocol";
import { assert, describe, expect, it } from "vite-plus/test";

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

const CHECKSUM_LENGTH = 64;
const checksum = "a".repeat(CHECKSUM_LENGTH);
const migration = "2_second";
const applied = { catalogVersion: 1, checksum, name: "1_first" };

const check = async (...entries: ReadonlyArray<ReturnType<typeof entryOf>>) =>
  checkSteps({ agreed: null, file: { checksum, migration, ops: await Promise.all(entries) }, ledger: [] });

const fileOf = async (...ops: ReadonlyArray<Op>) => ({
  checksum,
  migration,
  ops: await Promise.all(ops.map(async (op, index) => entryOf({ id: index + 1, op })))
});

type Agreed = Readonly<{
  file: Awaited<ReturnType<typeof fileOf>>;
  ledger: Parameters<typeof checkSteps>[0]["ledger"];
}>;

const agreementOf = async ({ file, ledger }: Agreed) => {
  const output = await checkSteps({ agreed: null, file, ledger });

  assert(output.ok);

  return output.agreement;
};

describe("checkSteps", () => {
  it("accepts the operations that have their hashes, and answers an agreement on the file and the ledger", async () => {
    const file = await fileOf(sso, tier);

    expect(await checkSteps({ agreed: null, file, ledger: [applied] })).toStrictEqual({
      agreement: await hashValue({
        checksum,
        format: 1,
        hashes: [await hashValue(sso), await hashValue(tier)],
        migration,
        previous: applied
      }),
      ok: true
    });
  });

  it("accepts a file without operations", async () => {
    expect(await check()).toMatchObject({ ok: true });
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

  it("accepts the agreement that it answered for the same file and ledger", async () => {
    const given = { file: await fileOf(sso, tier), ledger: [applied] };
    const agreed = await agreementOf(given);

    expect(await checkSteps({ agreed, ...given })).toStrictEqual({ agreement: agreed, ok: true });
  });

  it.each<{ change: (given: Agreed) => Promise<Agreed> | Agreed; what: string }>([
    {
      change: async ({ ledger }) => ({ file: await fileOf(sso, { ...tier, key: "plan" }), ledger }),
      what: "other steps"
    },
    { change: async ({ ledger }) => ({ file: await fileOf(sso), ledger }), what: "a dropped step" },
    { change: async ({ ledger }) => ({ file: await fileOf(tier, sso), ledger }), what: "swapped steps" },
    {
      change: ({ file, ledger }) => ({ file: { ...file, checksum: "b".repeat(CHECKSUM_LENGTH) }, ledger }),
      what: "another checksum"
    },
    { change: ({ file, ledger }) => ({ file: { ...file, migration: "3_third" }, ledger }), what: "another name" },
    {
      change: ({ file }) => ({ file, ledger: [{ ...applied, checksum: "b".repeat(CHECKSUM_LENGTH) }] }),
      what: "another last applied migration"
    },
    { change: ({ file }) => ({ file, ledger: [] }), what: "an empty ledger" }
  ])("refuses, without naming a step, $what than agreed on", async ({ change }) => {
    const given = { file: await fileOf(sso, tier), ledger: [applied] };
    const agreed = await agreementOf(given);
    const sent = await change(given);

    expect(await checkSteps({ agreed, ...sent })).toStrictEqual({
      code: "step_mismatch",
      detail: `The migration ${sent.file.migration}, or the catalog before it, is not what was agreed on`,
      ok: false
    });
  });
});
