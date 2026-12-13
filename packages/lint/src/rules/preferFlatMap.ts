import { defineRule, type ESTree, type Fixer, type SourceCode } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { ONE, ZERO } from "../constants.js";
import { calleeName, isFunction } from "../utils/ast.js";
import { applyReplacements, collectReferences, planDestructure, referencesTo } from "../utils/destructure.js";

type Node = ESTree.Node;

type Callback = {
  param: Nullable<ESTree.IdentifierReference | ESTree.ObjectPattern>;
  body: Node;
  fn: ESTree.ArrowFunctionExpression | ESTree.Function;
};

// `{ id, name }` with nothing but shorthand properties — no defaults, renames, or rest.
const shorthandNames = (pattern: ESTree.ObjectPattern): Nullable<string[]> => {
  const names: string[] = [];

  for (const property of pattern.properties) {
    if (
      property.type !== "Property" ||
      property.computed ||
      property.key.type !== "Identifier" ||
      property.value.type !== "Identifier" ||
      property.key.name !== property.value.name
    ) {
      return null;
    }
    names.push(property.key.name);
  }

  return names;
};

// An expression body, or the argument of the one `return` of a block body.
const returnedExpression = (body: Nullable<Node>): Nullable<Node> => {
  if (!body) {
    return null;
  }

  if (body.type !== "BlockStatement") {
    return body;
  }
  const [statement] = body.body;

  return body.body.length === ONE && statement?.type === "ReturnStatement" ? statement.argument : null;
};

// `(x) => expr`, `({ a }) => expr`, `(x) => { return expr; }`, or `() => expr` — one parameter at
// most, so it can't depend on the index (which differs once filter and map are merged).
const asSimpleCallback = (node: Node | undefined): Nullable<Callback> => {
  if (!isFunction(node) || node.async || node.generator || node.params.length > ONE) {
    return null;
  }
  const [param] = node.params;
  const isPlain = !param || param.type === "Identifier";
  const isShorthandPattern = param?.type === "ObjectPattern" && Boolean(shorthandNames(param));

  if (!isPlain && !isShorthandPattern) {
    return null;
  }
  const { body } = node;
  const returned = returnedExpression(body);

  return returned ? { body: returned, fn: node, param: (param as Callback["param"]) ?? null } : null;
};

const namesUsedIn = ({ callback, sourceCode }: { callback: Callback; sourceCode: SourceCode }) =>
  new Set(
    collectReferences(sourceCode.getScope(callback.fn)).flatMap(({ identifier }) =>
      identifier.start >= callback.body.start && identifier.end <= callback.body.end ? [identifier.name] : []
    )
  );

const paramVariable = ({ callback, sourceCode }: { callback: Callback; sourceCode: SourceCode }) =>
  callback.param?.type === "Identifier"
    ? sourceCode
        .getScope(callback.fn)
        .variables.find((variable) => variable.name === (callback.param as ESTree.IdentifierReference).name)
    : undefined;

// A callback's body rewritten against a destructured parameter, with the fields it needs.
const asDestructured = ({
  callback,
  sourceCode
}: {
  callback: Callback;
  sourceCode: SourceCode;
}): Nullable<{ names: string[]; text: string }> => {
  const { param, body } = callback;

  if (!param) {
    return { names: [], text: sourceCode.getText(body) };
  }

  if (param.type === "ObjectPattern") {
    return { names: shorthandNames(param) ?? [], text: sourceCode.getText(body) };
  }
  const variable = paramVariable({ callback, sourceCode });

  if (!variable) {
    return null;
  }
  const scope = sourceCode.getScope(callback.fn);
  const range: [number, number] = [body.start, body.end];
  const plan = planDestructure({ range, scope, variable });

  // Every use has to be a field read: `x` passed on whole has no destructured equivalent.
  if (!plan || plan.replacements.length !== referencesTo({ range, scope, variable }).length) {
    return null;
  }

  return {
    names: plan.names,
    text: applyReplacements({ node: body, replacements: plan.replacements, sourceCode })
  };
};

// `(p) => p.enabled` read as `(platform) => platform.enabled`, for merging under the map's name.
const renamedBody = ({
  callback,
  name,
  sourceCode
}: {
  callback: Callback;
  name: string;
  sourceCode: SourceCode;
}): Nullable<string> => {
  const { param, body, fn } = callback;
  const text = sourceCode.getText(body);

  if (param?.type !== "Identifier" || param.name === name) {
    return text;
  }
  const variable = paramVariable({ callback, sourceCode });

  if (!variable) {
    return null;
  }
  const scope = sourceCode.getScope(fn);
  // The new name must not already mean something inside the body.
  const clashes =
    namesUsedIn({ callback, sourceCode }).has(name) ||
    scope.childScopes.some(({ variables }) => variables.some((candidate) => candidate.name === name));

  if (clashes) {
    return null;
  }
  const uses = referencesTo({ range: [body.start, body.end], scope, variable }).toSorted(
    (a, b) => b.identifier.start - a.identifier.start
  );
  let renamed = text;

  for (const { identifier } of uses) {
    renamed = renamed.slice(ZERO, identifier.start - body.start) + name + renamed.slice(identifier.end - body.start);
  }

  return renamed;
};

const LOOSER_THAN_CONDITIONAL = new Set([
  "ConditionalExpression",
  "AssignmentExpression",
  "ArrowFunctionExpression",
  "YieldExpression",
  "SequenceExpression"
]);

type Merged = { param: string; condition: string; element: string };

const mergeCallbacks = ({
  filter,
  mapper,
  sourceCode
}: {
  filter: Node;
  mapper: Callback;
  sourceCode: SourceCode;
}): Nullable<Merged> => {
  const element = (text: string): string => (mapper.body.type === "SequenceExpression" ? `(${text})` : text);
  // Pasted before `?`, a condition that binds looser than a conditional would swallow it.
  const guard = ({ text, body }: { text: string; body: Node }): string =>
    LOOSER_THAN_CONDITIONAL.has(body.type) ? `(${text})` : text;

  if (filter.type === "Identifier" && filter.name === "Boolean") {
    if (mapper.param?.type === "ObjectPattern") {
      return null;
    }
    const name = mapper.param?.name ?? "item";

    return { condition: name, element: element(sourceCode.getText(mapper.body)), param: name };
  }
  const keep = asSimpleCallback(filter);

  if (!keep) {
    return null;
  }

  // Neither destructures: share one plain parameter, named after the map's.
  if (keep.param?.type !== "ObjectPattern" && mapper.param?.type !== "ObjectPattern") {
    const name = mapper.param?.name ?? keep.param?.name ?? "item";
    const condition = renamedBody({ callback: keep, name, sourceCode });

    return condition === null
      ? null
      : {
          condition: guard({ body: keep.body, text: condition }),
          element: element(sourceCode.getText(mapper.body)),
          param: name
        };
  }

  // Otherwise merge into one destructured parameter, `({ id, name })`.
  const sides = [keep, mapper].map((callback) => ({
    callback,
    shape: asDestructured({ callback, sourceCode })
  }));

  if (sides.some(({ shape }) => !shape)) {
    return null;
  }
  const names = [...new Set(sides.flatMap(({ shape }) => shape?.names ?? []))];
  // A field the other side brings in mustn't capture a name this side already uses.
  const captures = sides.some(({ callback, shape }) => {
    const used = namesUsedIn({ callback, sourceCode });

    return names.some((name) => !shape?.names.includes(name) && used.has(name));
  });

  if (captures) {
    return null;
  }
  const [condition, value] = sides.map(({ shape }) => shape?.text ?? "");

  return {
    condition: guard({ body: keep.body, text: condition ?? "" }),
    element: element(value ?? ""),
    param: `{ ${names.join(", ")} }`
  };
};

export const preferFlatMap = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        if (calleeName(node) !== "map" || node.callee.type !== "MemberExpression" || node.arguments.length !== ONE) {
          return;
        }
        const filterCall = node.callee.object;

        if (
          filterCall.type !== "CallExpression" ||
          calleeName(filterCall) !== "filter" ||
          filterCall.callee.type !== "MemberExpression" ||
          filterCall.arguments.length !== ONE
        ) {
          return;
        }
        const list = filterCall.callee.object;
        const mapper = asSimpleCallback(node.arguments[ZERO]);
        const [filter] = filterCall.arguments;
        const merged = mapper && filter ? mergeCallbacks({ filter, mapper, sourceCode }) : null;

        const fix = merged
          ? (fixer: Fixer) =>
              fixer.replaceText(
                node,
                `${sourceCode.getText(list)}.flatMap((${merged.param}) => (${merged.condition} ? [${merged.element}] : []))`
              )
          : undefined;
        context.report({ fix, messageId: "useFlatMap", node: filterCall.callee.property });
      }
    };
  },
  meta: {
    docs: { description: "Use one flatMap instead of filter(…).map(…)." },
    fixable: "code",
    messages: {
      useFlatMap: "Use one `.flatMap()` — `(x) => (keep(x) ? [toY(x)] : [])` — instead of `.filter().map()`."
    },
    schema: [],
    type: "suggestion"
  }
});
