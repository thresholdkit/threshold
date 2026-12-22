import { ok } from "@thresholdkit/utilities";
import { expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createTestDb } from "../testing/testDb.testUtils";
import { type ActionContext, defineAction } from "./defineAction";

const { db } = createTestDb();
const context = {
  db,
  now: new Date(0),
  principal: "user:1",
  resolution: { chain: [{ kind: "instance" }], target: { kind: "instance" } }
} as const satisfies ActionContext;

const createDoubling = () => {
  const run = vi.fn(async ({ input }: { input: { page: number } }) => ok({ output: input.page * 2 }));
  const action = defineAction({
    class: "read",
    input: z.object({ page: z.coerce.number() }),
    output: z.number(),
    policy: { list: true },
    run
  });

  return { action, run };
};

it("passes parsed input to run", async () => {
  const { action, run } = createDoubling();

  const result = await action.run({ context, input: { page: "2" } });

  expect(result).toStrictEqual({ ok: true, output: 4 });
  expect(run).toHaveBeenCalledExactlyOnceWith({ context, input: { page: 2 } });
});

it("answers invalid_input without calling run", async () => {
  const { action, run } = createDoubling();

  const result = await action.run({ context, input: { page: "two" } });

  expect(result).toStrictEqual({ code: "invalid_input", ok: false });
  expect(run).not.toHaveBeenCalled();
});
