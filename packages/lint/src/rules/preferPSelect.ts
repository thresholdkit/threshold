import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { childNodes } from "../utils/ast";
import { findMatchRoot, methodName, trackMatchImports } from "../utils/matchUtils";

type Node = ESTree.Node;

const isPSelect = (node: Node): boolean =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "P" &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "select";

const containsPSelect = (node: Node): boolean => isPSelect(node) || childNodes(node).some(containsPSelect);

const handlerObjectParam = (handler: Node): Nullable<ESTree.ObjectPattern> => {
  if (handler.type !== "ArrowFunctionExpression" && handler.type !== "FunctionExpression") {
    return null;
  }
  const [param, ...rest] = handler.params;

  return !rest.length && param?.type === "ObjectPattern" ? param : null;
};

const propertyName = (property: ESTree.ObjectPattern["properties"][number] | undefined): Nullable<string> =>
  property?.type === "Property" && property.key.type === "Identifier" ? property.key.name : null;

// `{ left: { data: before } }` → "left.data": the first path the handler reaches into.
const nestedPath = (param: ESTree.ObjectPattern): Nullable<string> => {
  for (const property of param.properties) {
    const name = propertyName(property);

    if (name === null || property.type !== "Property" || property.value.type !== "ObjectPattern") {
      continue;
    }
    const inner = nestedPath(property.value) ?? propertyName(property.value.properties[0]);

    return inner === null ? name : `${name}.${inner}`;
  }

  return null;
};

// Report-only: whether `P.select()` fits (renaming, several arms sharing a handler, a field the
// pattern doesn't mention) is the author's call.
export const preferPSelect = defineRule({
  create(context) {
    const matchNames = new Set<string>();

    return {
      CallExpression(node) {
        if (!matchNames.size || methodName(node) !== "with") {
          return;
        }

        if (!findMatchRoot({ call: node, matchNames })) {
          return;
        }
        const [pattern, handler, ...rest] = node.arguments;

        if (rest.length || pattern?.type !== "ObjectExpression" || !handler) {
          return;
        }
        const param = handlerObjectParam(handler);

        if (!param || containsPSelect(pattern)) {
          return;
        }
        const [only] = param.properties;
        const field = param.properties.length === 1 && only ? propertyName(only) : null;
        const path = nestedPath(param);

        if (field !== null) {
          context.report({ data: { field }, messageId: "useSelect", node: handler });
        } else if (path !== null) {
          context.report({ data: { path }, messageId: "useNestedSelect", node: handler });
        }
      },
      ImportDeclaration: trackMatchImports(matchNames)
    };
  },
  meta: {
    docs: {
      description: "Narrow a ts-pattern handler that reads a single field of the matched value with `P.select()`."
    },
    messages: {
      useNestedSelect:
        'This handler reaches into `{{path}}` — select it in the pattern (`P.select("name", pattern)` for several, `P.select(pattern)` for one) so the handler receives just that.',
      useSelect:
        "This handler only uses `{{field}}` of the matched value — select it in the pattern (`{{field}}: P.select()`) so the handler receives just that."
    },
    schema: [],
    type: "suggestion"
  }
});
