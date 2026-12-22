import type { Kysely } from "kysely";

import { type FailureOutput, type SuccessOutput, type UnionOf, nook } from "@thresholdkit/utilities";
import { z } from "zod";

import type { Subject } from "../identity/subject";
import type { Resolution } from "../structure/defineStructure";

export const actionClasses = {
  management: "management",
  operation: "operation",
  read: "read",
  security: "security"
} as const;

export type ActionClass = UnionOf<typeof actionClasses>;

export type Policy<Permission extends string = string> = { permission: Permission } | { owner: true } | { list: true };

export type ActionContext = {
  db: Kysely<unknown>;
  now: Date;
  principal: Subject;
  resolution: Resolution<unknown, string>;
};

export type ActionOutput<Output> = SuccessOutput<{ output: Output }> | FailureOutput<{ code: string }>;

export const actionErrorCodes = { invalidInput: "invalid_input" } as const;

export type ActionDef<Permission extends string = string> = {
  class: ActionClass;
  input: z.core.$ZodType;
  output: z.core.$ZodType;
  policy: Policy<Permission>;
  run: (a: { context: ActionContext; input: unknown }) => Promise<ActionOutput<unknown>>;
};

// Types `run` from the schemas and parses the input in one place, so the caller passes the raw input.
export const defineAction = <
  Input extends z.core.$ZodType,
  Output extends z.core.$ZodType,
  const Permission extends string = never
>({
  run,
  ...action
}: Omit<ActionDef<Permission>, "input" | "output" | "run"> & {
  input: Input;
  output: Output;
  run: (a: { context: ActionContext; input: z.output<Input> }) => Promise<ActionOutput<z.input<Output>>>;
}): ActionDef<Permission> => ({
  ...action,
  run: async ({ context, input }) => {
    const parsed = await z.safeParseAsync(action.input, input);

    return parsed.success ? run({ context, input: parsed.data }) : nook({ code: actionErrorCodes.invalidInput });
  }
});
