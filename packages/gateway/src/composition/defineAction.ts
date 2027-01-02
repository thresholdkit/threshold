import type { Kysely, Transaction } from "kysely";

import { failureStatuses } from "@thresholdkit/routes";
import {
  type FailureOutput,
  type Nullable,
  type Refused,
  type SuccessOutput,
  type Widened,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { z } from "zod";

import type { NewOwnerErrorCode } from "../access/checkNewOwner";
import type { ScopeAccess } from "../authorization/rules";
import type { Visibility } from "../authorization/visibility";
import type { Subject } from "../identity/subject";
import type { Resolution, ScopeRef } from "../structure/defineStructure";
import type { ActionClass } from "./actionClasses";

import { type ActionError, defineErrors } from "../errors/defineErrors";

export type Policy<Permission extends string = string> = { permission: Permission } | { owner: true } | { list: true };

// The gateway authorizes the target of a request and nothing else. An action checks every other id in its input, and the
// kind of the target where that matters.
export type ActionContext = {
  // Everything the caller holds at the target.
  access: () => Promise<ScopeAccess>;
  // What the caller holds at another scope, or null when that scope no longer resolves. It asks the owner stores, so it
  // is not for use inside a transaction.
  accessAt: (scope: ScopeRef) => Promise<Nullable<ScopeAccess>>;
  // For an action that creates a scope: call it inside `tx`, before the inserts. The action's target must be the new
  // scope's parent. It locks what a new owner needs and checks that `owner` may be one: a member of every scope in
  // `memberOf`, which name existing scopes only, and a live key without an expiry. A user cannot own a scope yet.
  // It also asks the action's policy again, and answers `forbidden` to a caller that the policy no longer allows.
  checkNewOwner: (a: {
    memberOf: ReadonlyList<ScopeRef>;
    owner: Subject;
    tx: Transaction<unknown>;
  }) => Promise<SuccessOutput | FailureOutput<{ code: NewOwnerErrorCode }>>;
  db: Kysely<unknown>;
  // What the caller holds at the instance, read again inside `tx`, from the key on. For a write at the instance that has
  // locked rows: by then the key may be revoked, or a binding removed.
  instanceAccess: (a: { tx: Transaction<unknown> }) => Promise<ScopeAccess>;
  now: Date;
  principal: Subject;
  resolution: Resolution<unknown, string>;
  // Asks the owner stores only when called.
  visibility: () => Promise<Visibility>;
};

export type ActionOutput<Output, Code extends string = string> =
  | SuccessOutput<{ output: Output }>
  | FailureOutput<{ code: Code }>;

// Every action can answer this one, so no action lists it.
export const actionErrors = defineErrors({
  invalidInput: {
    code: "invalid_input",
    status: failureStatuses.badRequest,
    summary: "The input of the request is not valid."
  }
});

// Keeps the types of the input and the output, for whoever maps a request to an action. `run` still takes anything,
// since it parses what it gets.
export type ActionDef<
  Permission extends string = string,
  Input extends z.core.$ZodType = z.core.$ZodType,
  Output extends z.core.$ZodType = z.core.$ZodType,
  Class extends ActionClass = ActionClass
> = {
  /**
   * The kind of thing the action does, one of `actionClasses`. A module's admission check gets it, and can refuse the
   * request by it before the action runs. A `GET` route runs only a `read` action.
   */
  class: Class;
  /** The errors of its own that `run` may return. */
  errors: ReadonlyList<ActionError>;
  input: Input;
  output: Output;
  /** Who may run the action: a caller with a permission, an owner, or any caller that an open `list` admits. */
  policy: Policy<Permission>;
  run: (a: { context: ActionContext; input: unknown }) => Promise<ActionOutput<unknown>>;
  /** One line saying what the action does, for people who read an API document. It cannot be blank. */
  summary: string;
};

// An action under its full name, which `defineActions` takes from the command.
export type NamedAction<Name extends string = string, Permission extends string = string> = ActionDef<Permission> & {
  name: Name;
};

// What an action may list: nothing that is left out on one branch and not on another.
type ErrorList = readonly ActionError[] | undefined;

// `Widened` of a union asks for a key when one member is written out, so each member is asked on its own.
type AnyText<Code extends string> = Code extends unknown ? Widened<Code> : never;

// `run` is held to the codes of the list, so the list has to be there and each of its codes has to be written out.
type ErrorsFit<Errors extends ErrorList> = undefined extends Errors
  ? Refused<"the list of errors may be undefined: give a list on every branch, or an empty one">
  : true extends AnyText<NonNullable<Errors>[number]["code"]>
    ? Refused<"a code of this list is any text: declare the errors with defineErrors and keep their type">
    : unknown;

// Types `run` from the schemas and parses the input and the output in one place: the caller passes the raw input, and
// only what the output schema declares comes back.
// NoInfer keeps the surrounding type, as in an action written inside `defineActions`, from widening the permission.
export const defineAction = <
  Input extends z.core.$ZodType,
  Output extends z.core.$ZodType,
  const Permission extends string = never,
  const Errors extends ErrorList = readonly [],
  const Class extends ActionClass = ActionClass
>({
  errors,
  run,
  ...action
}: (
  | {
      /**
       * The errors that `run` may return, from `defineErrors`. It can return no other code, and may leave this out without
       * one. A list is there on every branch, and its codes are written out: a list typed as `ActionError[]` is refused.
       */
      errors: Errors & ErrorsFit<Errors>;
    }
  | { errors?: never }
) &
  Omit<ActionDef<Permission, z.core.$ZodType, z.core.$ZodType, Class>, "errors" | "input" | "output" | "run"> & {
    /** The schema of what the action takes. `run` gets its parsed value. */
    input: Input;
    /** The schema of what the action answers a success with. Only what it declares is given back. */
    output: Output;
    /** What the action does. It is called with input that has passed `input`. */
    run: (a: {
      context: ActionContext;
      input: z.output<Input>;
    }) => Promise<
      ActionOutput<
        z.input<Output>,
        NoInfer<NonNullable<Errors>[number]["code"]> | typeof actionErrors.invalidInput.code
      >
    >;
  }): ActionDef<NoInfer<Permission>, NoInfer<Input>, NoInfer<Output>, NoInfer<Class>> => ({
  ...action,
  errors: errors ?? [],
  run: async ({ context, input }) => {
    const parsed = await z.safeParseAsync(action.input, input);

    if (!parsed.success) {
      return nook({ code: actionErrors.invalidInput.code });
    }

    const result = await run({ context, input: parsed.data });

    // A mismatch is a bug in the action, so it throws. Zod leaves the values out of its error.
    return result.ok ? ok({ output: await z.parseAsync(action.output, result.output) }) : result;
  }
});
