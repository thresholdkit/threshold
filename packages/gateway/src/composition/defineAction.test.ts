import { ok } from "@thresholdkit/utilities";
import { expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createTestDb } from "../testing/testDb.testUtils";
import { actionClasses } from "./actionClasses";
import { type ActionContext, defineAction } from "./defineAction";

const { db } = createTestDb();
const context = {
  access: async () => ({ isOwner: false, permissions: new Set<string>() }),
  accessAt: async () => null,
  checkNewOwner: async () => ok(),
  db,
  instanceAccess: async () => ({ isOwner: false, permissions: new Set<string>() }),
  now: new Date(0),
  principal: "user:1",
  resolution: { chain: [{ kind: "instance" }], target: { kind: "instance" } },
  visibility: async () => ({ everything: true })
} as const satisfies ActionContext;

const createDoubling = () => {
  const run = vi.fn(async ({ input }: { input: { page: number } }) => ok({ output: input.page * 2 }));
  const action = defineAction({
    class: actionClasses.read,
    input: z.object({ page: z.coerce.number() }),
    output: z.number(),
    policy: { list: true },
    run,
    summary: "A test action."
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

const createReading = (output: unknown) =>
  defineAction({
    class: actionClasses.read,
    input: z.object({}),
    output: z.object({ name: z.string() }),
    policy: { list: true },
    // A row read from a table can hold more than the schema declares, or something else.
    run: async () => ok({ output: output as { name: string } }),
    summary: "A test action."
  });

it("returns only what the output schema declares", async () => {
  const action = createReading({ name: "home", secretHash: "s3cret" });

  expect(await action.run({ context, input: {} })).toStrictEqual({ ok: true, output: { name: "home" } });
});

it("rejects an output that does not match its schema, without the value", async () => {
  const action = createReading({ name: ["s3cret"] });

  const error = await action.run({ context, input: {} }).catch((error_: unknown) => error_);

  expect(error).toBeInstanceOf(z.core.$ZodError);
  expect(String(error)).not.toContain("s3cret");
});
