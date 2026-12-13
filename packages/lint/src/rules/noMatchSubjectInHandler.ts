import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree, type Fix, type Fixer, type SourceCode, type Variable } from "vite-plus/lint/plugins";

import {
  collectReferences,
  type DestructurePlan,
  planDestructure,
  referencesTo,
  asFieldRead
} from "../utils/destructure";
import { findMatchRoot, methodName, subjectRoots, trackMatchImports, unwrapExpression } from "../utils/matchUtils";

type Node = ESTree.Node;

// `.otherwise` is left out: it receives the un-narrowed input, so `.otherwise(() => state)` loses nothing.
const handlerOf = (call: ESTree.CallExpression): Node | undefined =>
  methodName(call) === "with" ? call.arguments.at(-1) : undefined;

const isFunction = (node: Node | undefined): node is ESTree.Function | ESTree.ArrowFunctionExpression =>
  node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression";

// Every call in `match(x).with(..)….exhaustive()`, innermost first.
const chainCalls = (root: ESTree.CallExpression): ESTree.CallExpression[] => {
  const calls: ESTree.CallExpression[] = [];
  let current: Node = root;

  while (
    current.parent.type === "MemberExpression" &&
    current.parent.object === current &&
    current.parent.parent.type === "CallExpression"
  ) {
    current = current.parent.parent;
    calls.push(current);
  }

  return calls;
};

// With `P.select` in the pattern, a handler's first argument is the selection, not the value.
const selectsFromPattern = ({ call, sourceCode }: { call: ESTree.CallExpression; sourceCode: SourceCode }): boolean =>
  call.arguments.slice(0, -1).some((pattern) => /\bselect\(/.test(sourceCode.getText(pattern)));

const shorthandNames = (pattern: ESTree.ObjectPattern): Set<string> =>
  new Set(
    pattern.properties.flatMap((property) =>
      property.type === "Property" &&
      property.key.type === "Identifier" &&
      property.value.type === "Identifier" &&
      property.key.name === property.value.name
        ? [property.key.name]
        : []
    )
  );

// Edits that make the handler take what it reads: `() => run.a` → `({ a }) => a`, and
// `({ id }) => run.a` → `({ id, a }) => a`. Null when the parameter can't take more fields.
const destructureInHandler = ({
  fixer,
  handler,
  plan,
  sourceCode
}: {
  fixer: Fixer;
  handler: ESTree.Function | ESTree.ArrowFunctionExpression;
  plan: DestructurePlan;
  sourceCode: SourceCode;
}): Nullable<Fix[]> => {
  if (!handler.body || !plan.names.length) {
    return null;
  }
  const fixes = plan.replacements.map(({ range, text }) => fixer.replaceTextRange(range, text));
  const [param] = handler.params;

  if (!param) {
    const head = sourceCode.getText(handler).slice(0, handler.body.start - handler.start);
    const emptyParams = /\(\s*\)/.exec(head);

    if (!emptyParams) {
      return null;
    }
    const open = handler.start + emptyParams.index + 1;

    return [...fixes, fixer.insertTextAfterRange([open - 1, open], `{ ${plan.names.join(", ")} }`)];
  }

  if (param.type !== "ObjectPattern") {
    return null;
  }
  const bound = shorthandNames(param);
  const params = sourceCode.getScope(handler).variables.map(({ name }) => name);
  const missing = plan.names.filter((name) => !bound.has(name));

  // A field already bound under an alias, or a name taken by another parameter.
  if (missing.some((name) => params.includes(name))) {
    return null;
  }

  if (!missing.length) {
    return fixes;
  }

  const last = param.properties.at(-1);

  if (!last) {
    return [...fixes, fixer.replaceText(param, `{ ${missing.join(", ")} }`)];
  }

  if (last.type === "RestElement") {
    return null;
  }

  return [...fixes, fixer.insertTextAfter(last, `, ${missing.join(", ")}`)];
};

export const noMatchSubjectInHandler = defineRule({
  create(context) {
    const matchNames = new Set<string>();
    const { sourceCode } = context;

    const resolve = (identifier: ESTree.IdentifierReference): Nullable<Variable> =>
      sourceCode.getScope(identifier).references.find((ref) => ref.identifier === identifier)?.resolved ?? null;
    const fixedChains = new Set<Node>();

    const planFor = ({
      handler,
      variable
    }: {
      handler: ESTree.Function | ESTree.ArrowFunctionExpression;
      variable: Variable;
    }): Nullable<DestructurePlan> =>
      handler.body
        ? planDestructure({
            range: [handler.body.start, handler.body.end],
            scope: sourceCode.getScope(handler),
            variable
          })
        : null;

    // `match(run.status)` → `match(run)` with every pattern moved under `{ status: … }` and each
    // handler destructuring the fields it reads. Only when no handler already takes the field value.
    const wholeObjectFix = ({
      root,
      argument,
      subject,
      variable
    }: {
      root: ESTree.CallExpression;
      argument: Node;
      subject: ESTree.MemberExpression & {
        object: ESTree.IdentifierReference;
        property: ESTree.IdentifierName;
      };
      variable: Variable;
    }) => {
      if (fixedChains.has(root)) {
        return undefined;
      }
      const calls = chainCalls(root);
      const withCalls = calls.filter((call) => methodName(call) === "with");
      const isRewritable = calls.every((call) => {
        const name = methodName(call);

        if (name === "when") {
          return false;
        }

        if (name === "otherwise") {
          return !isFunction(call.arguments[0]) || !call.arguments[0].params.length;
        }

        if (name !== "with") {
          return true;
        }
        const handler = call.arguments.at(-1);

        return isFunction(handler) && !handler.params.length && !selectsFromPattern({ call, sourceCode });
      });

      if (!isRewritable) {
        return undefined;
      }
      const plans = withCalls.map((call) =>
        planFor({ handler: call.arguments.at(-1) as ESTree.ArrowFunctionExpression, variable })
      );

      if (plans.some((plan) => !plan)) {
        return undefined;
      }
      fixedChains.add(root);

      return (fixer: Fixer) => {
        const fixes: Fix[] = [fixer.replaceText(argument, subject.object.name)];
        withCalls.forEach((call, index) => {
          for (const pattern of call.arguments.slice(0, -1)) {
            fixes.push(fixer.replaceText(pattern, `{ ${subject.property.name}: ${sourceCode.getText(pattern)} }`));
          }
          const plan = plans[index] as DestructurePlan;
          const handler = call.arguments.at(-1) as ESTree.ArrowFunctionExpression;
          fixes.push(...(destructureInHandler({ fixer, handler, plan, sourceCode }) ?? []));
        });

        return fixes;
      };
    };

    return {
      CallExpression(node) {
        if (!matchNames.size) {
          return;
        }
        const handler = handlerOf(node);

        if (!isFunction(handler)) {
          return;
        }
        const root = findMatchRoot({ call: node, matchNames });
        const [argument] = root?.arguments ?? [];

        if (!root || !argument) {
          return;
        }
        const subject = unwrapExpression(argument);
        const scope = sourceCode.getScope(handler);
        const range: [number, number] = [handler.start, handler.end];

        // match(run): only field reads lose narrowing; passing `run` on whole is fine.
        if (subject.type === "Identifier") {
          const variable = resolve(subject as ESTree.IdentifierReference);

          if (!variable) {
            return;
          }
          const reads = referencesTo({ range, scope, variable })
            .map(({ identifier }) => asFieldRead(identifier))
            .filter((member) => member !== null);
          const [first] = reads;

          if (!first) {
            return;
          }
          const plan = selectsFromPattern({ call: node, sourceCode }) ? null : planFor({ handler, variable });
          const fix = plan ? (fixer: Fixer) => destructureInHandler({ fixer, handler, plan, sourceCode }) : undefined;
          reads.forEach((member, index) => {
            context.report({
              data: { field: (member.property as ESTree.IdentifierName).name, name: subject.name },
              fix: index === 0 ? fix : undefined,
              messageId: "readFromHandler",
              node: member
            });
          });

          return;
        }

        // match(run.status) and friends: any use of `run` in a handler means it was the real subject.
        const variables = new Set(
          subjectRoots(argument)
            .map(resolve)
            .filter((variable) => variable !== null)
        );
        const uses = collectReferences(scope).filter(({ resolved }) => resolved && variables.has(resolved));
        const [firstUse] = uses;

        if (!firstUse) {
          return;
        }
        const isFieldOfIdentifier =
          subject.type === "MemberExpression" &&
          !subject.computed &&
          subject.object.type === "Identifier" &&
          subject.property.type === "Identifier";
        const variable = firstUse.resolved;
        const fix =
          isFieldOfIdentifier && variable
            ? wholeObjectFix({
                argument,
                root,
                subject: subject as Parameters<typeof wholeObjectFix>[0]["subject"],
                variable
              })
            : undefined;
        uses.forEach(({ identifier }, index) => {
          context.report({
            data: { name: identifier.name },
            fix: index === 0 ? fix : undefined,
            messageId: "matchWholeObject",
            node: identifier
          });
        });
      },
      ImportDeclaration: trackMatchImports(matchNames)
    };
  },
  meta: {
    docs: {
      description: "Read fields from the ts-pattern handler's narrowed value, not from the outer variable."
    },
    fixable: "code",
    messages: {
      matchWholeObject:
        "`{{name}}` is matched through one of its fields — match on `{{name}}` itself and destructure what each branch needs.",
      readFromHandler:
        "`{{name}}.{{field}}` skips the branch's narrowing — destructure `{{field}}` from the handler's parameter."
    },
    schema: [],
    type: "problem"
  }
});
