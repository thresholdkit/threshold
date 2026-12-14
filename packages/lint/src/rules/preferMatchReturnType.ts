import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree } from "vite-plus/lint/plugins";

type Node = ESTree.Node;

// `match(x).with(…).exhaustive()` → the `match(x)` call at the bottom of the chain.
const matchRoot = (expression: Node): Nullable<{ root: ESTree.CallExpression; hasReturnType: boolean }> => {
  let hasReturnType = false;
  let current = expression;

  while (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
    const { property, computed } = current.callee;

    if (!computed && property.type === "Identifier" && property.name === "returnType") {
      hasReturnType = true;
    }
    current = current.callee.object;
  }

  return current.type === "CallExpression" && current.callee.type === "Identifier" && current.callee.name === "match"
    ? { hasReturnType, root: current }
    : null;
};

const returnedExpression = (fn: ESTree.ArrowFunctionExpression | ESTree.Function): Nullable<Node> => {
  const { body } = fn;

  if (body?.type !== "BlockStatement") {
    return body ?? null;
  }
  const [only] = body.body;

  return body.body.length === 1 && only?.type === "ReturnStatement" ? only.argument : null;
};

export const preferMatchReturnType = defineRule({
  create(context) {
    const { sourceCode } = context;

    const check = (fn: ESTree.ArrowFunctionExpression | ESTree.Function) => {
      const { returnType } = fn;

      // Async wraps the type in a Promise, which `.returnType` can't express.
      if (!returnType || fn.async || fn.generator) {
        return;
      }

      if (returnType.typeAnnotation.type === "TSTypePredicate") {
        return;
      }
      const expression = returnedExpression(fn);
      const found = expression && matchRoot(expression);

      if (!found) {
        return;
      }
      const { root, hasReturnType } = found;
      context.report({
        // A second `.returnType` would be redundant at best, so only the annotation goes.
        fix: (fixer) => [
          fixer.remove(returnType),
          ...(hasReturnType
            ? []
            : [fixer.insertTextAfter(root, `.returnType<${sourceCode.getText(returnType.typeAnnotation)}>()`)])
        ],
        messageId: "useReturnType",
        node: returnType
      });
    };

    return {
      ArrowFunctionExpression: check,
      FunctionDeclaration: check,
      FunctionExpression: check
    };
  },
  meta: {
    docs: {
      description: "A function that only returns a match types it with `.returnType<T>()`."
    },
    fixable: "code",
    messages: {
      useReturnType:
        "The function only returns a `match` — drop the return type and put it on `.returnType<T>()` after `match(…)`."
    },
    schema: [],
    type: "suggestion"
  }
});
