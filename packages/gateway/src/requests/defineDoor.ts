import type { Kysely, Transaction } from "kysely";

import { type RunCommand, type RunResult, type defineEngine, catalogCommands } from "@thresholdkit/engine";
import { type ApplyMessage, applyRequestSchema } from "@thresholdkit/migration-protocol";
import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { match } from "ts-pattern";

import type { Composition } from "../composition/defineComposition";
import type { Notice } from "../composition/defineModule";

import { checkNewOwner } from "../access/checkNewOwner";
import { defineComposedAuthorizer, toOwnerStores } from "../authorization/authorizer";
import { commandPolicies } from "../authorization/commandPolicies";
import { toPermissionCatalog } from "../authorization/permissionCatalog";
import { readVisibility } from "../authorization/visibility";
import {
  type ActionContext,
  type ActionDef,
  type ActionOutput,
  type NamedAction,
  actionErrors
} from "../composition/defineAction";
import { type Caller, findCaller } from "../identity/callerReader";
import { once } from "../shared/once";
import { INSTANCE_KIND, type ResolvedTarget, type ScopeRef, targetKinds } from "../structure/defineStructure";
import { isSameScope } from "../structure/scopeId";
import { type GateOperation, type GateRefusal, defineGate } from "./gate";
import { toTargetScope } from "./targetScope";

export type DoorCall = { credential: Nullable<string>; requestId: string; target: Nullable<string> };

export type DoorOutput<Result> = SuccessOutput<{ notices: ReadonlyList<Notice>; result: Result }> | GateRefusal;

// What a method of the Door gets from the function that reads a request's input: the input, or that it has none.
export type DoorInput<Input = unknown> =
  | SuccessOutput<{ input: Input }>
  | FailureOutput<{ code: typeof actionErrors.invalidInput.code }>;

type InvalidInput = Extract<DoorInput, { ok: false }>;

type RunCommands = { [Type in RunCommand["type"]]: Extract<RunCommand, { type: Type }> };

// What each read command takes, besides its type.
type RunInputs = { [Type in RunCommand["type"]]: Omit<RunCommands[Type], "type"> };

// A read command with its input, one type for each command, so that a union of commands takes no input that only one of
// them takes.
type RunRequest = {
  [Type in RunCommand["type"]]: { action: Type; input: () => Promise<DoorInput<RunInputs[Type]>> };
}[RunCommand["type"]];

export type ApplyResult = SuccessOutput<{ messages: AsyncIterable<ApplyMessage> }> | InvalidInput;

// Each answer says what the gate decided and what the work returned, and nothing else about the caller.
//
// `input` is called once, after the gate has admitted the caller, so nothing reads a refused request. It returns
// `invalid_input` for a request it cannot read, which the answer carries. What it throws, the method throws.
export type Door = {
  act: (
    a: DoorCall & { action: string; input: () => Promise<DoorInput> }
  ) => Promise<DoorOutput<ActionOutput<unknown>>>;
  // The input is an apply request, which the Door parses.
  apply: (
    a: DoorCall & {
      input: () => Promise<DoorInput>;
      // As `Engine.apply` takes it.
      onFailure?: (error: unknown) => void;
      signal: AbortSignal;
    }
  ) => Promise<DoorOutput<ApplyResult>>;
  run: <Type extends RunCommand["type"]>(
    a: DoorCall & { action: Type; input: () => Promise<DoorInput<RunInputs[Type]>> } & RunRequest
  ) => Promise<DoorOutput<InvalidInput | RunResult<RunCommands[Type]>>>;
};

const runPolicies = {
  [catalogCommands.ledger]: commandPolicies[catalogCommands.ledger],
  [catalogCommands.read]: commandPolicies[catalogCommands.read]
} satisfies Record<RunCommand["type"], unknown>;

// Each takes only the fields of its command, so the command that runs is the one whose policy the gate asked.
const runCommands: { [Type in RunCommand["type"]]: (input: RunInputs[Type]) => RunCommands[Type] } = {
  [catalogCommands.ledger]: () => ({ type: catalogCommands.ledger }),
  [catalogCommands.read]: ({ version }) => ({ type: catalogCommands.read, version })
};

// A Map, so a name such as "constructor" is never found on Object.prototype.
const runPoliciesByType = new Map(Object.entries(runPolicies));

// The engine works for one tenant, so a target without one cannot be used. A tenant may itself be null.
const tenantOf = <TenantRef>(target: ResolvedTarget<TenantRef>) =>
  match(target)
    .returnType<Nullable<{ tenant: TenantRef }>>()
    .with({ kind: targetKinds.tenant }, (tenantTarget) => tenantTarget)
    .with({ kind: targetKinds.instance }, () => null)
    .exhaustive();

const toCommandOperation = <TenantRef>({
  class: actionClass,
  policy
}: (typeof commandPolicies)[keyof typeof commandPolicies]): GateOperation<TenantRef, { tenant: TenantRef }> => ({
  actionClass,
  bind: tenantOf,
  policy
});

export const defineDoor = <TenantRef, Kind extends string>({
  composition,
  db,
  engine,
  issue
}: {
  composition: Pick<Composition<TenantRef, Kind>, "access" | "modules" | "structure" | "tenancy">;
  db: Kysely<unknown>;
} & Pick<ReturnType<typeof defineEngine<TenantRef>>, "engine" | "issue">): Door => {
  const catalog = toPermissionCatalog(composition);
  const authorizer = defineComposedAuthorizer({ catalog, composition, db });
  const gate = defineGate({ authorizer, composition, db });
  const owners = toOwnerStores(composition.modules);
  const actions = new Map<string, ActionDef>(
    [
      ...composition.modules.flatMap(({ actions: declared = {} }) => Object.values(declared)),
      ...Object.values(composition.access).flatMap((set): NamedAction[] => Object.values(set))
    ].map((action) => [action.name, action])
  );

  // Null for a scope that the structure no longer has or finds.
  const accessAtScope = async ({ caller, scope }: { caller: Caller; scope: ScopeRef }) => {
    const parsed = toTargetScope({
      scopeKinds: composition.structure.scopeKinds,
      target: "id" in scope ? `${scope.kind}:${scope.id}` : scope.kind
    });

    if (!parsed.ok) {
      return null;
    }

    const resolved = await composition.structure.resolve({ db, scope: parsed.scope });

    return resolved.ok ? authorizer.accessAt({ caller, chain: resolved.resolution.chain }) : null;
  };

  const toActionOperation = (definition: ActionDef): GateOperation<TenantRef, ActionDef> => ({
    actionClass: definition.class,
    bind: () => definition,
    policy: definition.policy
  });

  return {
    act: async ({ action, credential, input, target }) => {
      const definition = actions.get(action);
      const now = new Date();
      const passed = await gate({
        action,
        credential,
        now,
        operation: definition === undefined ? null : toActionOperation(definition),
        target
      });

      if (!passed.ok) {
        return passed;
      }

      const { access, bound, caller, notices, principal, resolution } = passed;
      const read = await input();

      if (!read.ok) {
        return ok({ notices, result: read });
      }

      const stillAllowed = async ({
        countsInstance,
        ownedScopes,
        tx
      }: {
        countsInstance: boolean;
        ownedScopes: ReadonlyList<ScopeRef>;
        tx: Transaction<unknown>;
      }) => {
        const again = await findCaller({ db: tx, key: credential });

        if (again === null) {
          return false;
        }

        const { chain } = resolution;
        const instance = countsInstance && again.ownsInstance ? chain.filter(({ kind }) => kind === INSTANCE_KIND) : [];
        const held = authorizer.accessOwning({ caller: again, chain, ownedScopes: [...instance, ...ownedScopes] });

        return authorizer.allows({ access: async () => held, caller: again, chain, policy: bound.policy });
      };
      const context: ActionContext = {
        access,
        // The target's answer is the one the gate may already hold.
        accessAt: async (scope) =>
          isSameScope(scope, resolution.chain[0]) ? access() : accessAtScope({ caller, scope }),
        checkNewOwner: async ({ memberOf, owner, tx }) =>
          checkNewOwner({
            chain: resolution.chain,
            memberOf,
            owner,
            owners,
            principal,
            scopeKinds: composition.structure.scopeKinds,
            stillAllowed: async (held) => stillAllowed({ ...held, tx }),
            tx
          }),
        db,
        instanceAccess: async ({ tx }) => {
          const again = await findCaller({ db: tx, key: credential });

          // At the instance the authorizer asks no owner store, so this runs nothing more on the transaction.
          return again === null
            ? { isOwner: false, permissions: new Set<string>() }
            : authorizer.accessAt({ caller: again, chain: [{ kind: INSTANCE_KIND }] });
        },
        now,
        principal,
        // Member by member: the compiler cannot widen Resolution as a whole for a generic Kind.
        resolution: { chain: resolution.chain, target: resolution.target },
        visibility: once(async () => readVisibility({ caller, db, owners }))
      };

      return ok({ notices, result: await bound.run({ context, input: read.input }) });
    },
    apply: async ({ credential, input, onFailure, requestId, signal, target }) => {
      const passed = await gate({
        action: catalogCommands.apply,
        credential,
        now: new Date(),
        operation: toCommandOperation<TenantRef>(commandPolicies[catalogCommands.apply]),
        target
      });

      if (!passed.ok) {
        return passed;
      }

      const { bound, notices, principal, recheck } = passed;
      const read = await input();

      if (!read.ok) {
        return ok({ notices, result: read });
      }

      const request = applyRequestSchema.safeParse(read.input);

      if (!request.success) {
        return ok({ notices, result: nook({ code: actionErrors.invalidInput.code }) });
      }

      const call = issue({
        actor: principal,
        command: { request: request.data, type: catalogCommands.apply },
        requestId,
        tenant: bound.tenant
      });

      return ok({ notices, result: ok({ messages: engine.apply({ call, guard: { recheck }, onFailure, signal }) }) });
    },
    run: async ({ action, credential, input, requestId, target }) => {
      const policy = runPoliciesByType.get(action);
      const passed = await gate({
        action,
        credential,
        now: new Date(),
        operation: policy === undefined ? null : toCommandOperation<TenantRef>(policy),
        target
      });

      if (!passed.ok) {
        return passed;
      }

      const { bound, notices, principal } = passed;
      const read = await input();

      if (!read.ok) {
        return ok({ notices, result: read });
      }

      const command = runCommands[action](read.input);
      const call = issue({ actor: principal, command, requestId, tenant: bound.tenant });

      return ok({ notices, result: await engine.run(call) });
    }
  };
};
