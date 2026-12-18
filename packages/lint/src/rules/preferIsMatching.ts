import type { Nullable } from "@thresholdkit/utilities";

import { defineRule, type ESTree, type SourceCode } from "vite-plus/lint/plugins";

type Node = ESTree.Node;
type KeyCheck = { key: string; subject: string };
type PatternCheck = KeyCheck & { pattern: string };

const flattenAnd = (node: Node): Node[] =>
  node.type === "LogicalExpression" && node.operator === "&&"
    ? [...flattenAnd(node.left), ...flattenAnd(node.right)]
    : [node];

const staticKey = (node: Node): Nullable<string> =>
  node.type === "Literal" && typeof node.value === "string" ? node.value : null;

const identifierName = (node: Node): Nullable<string> => (node.type === "Identifier" ? node.name : null);

// `"code" in error` → { key: "code", subject: "error" }
const inCheck = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }): Nullable<KeyCheck> => {
  if (node.type !== "BinaryExpression" || node.operator !== "in") {
    return null;
  }
  const key = staticKey(node.left);

  return key === null ? null : { key, subject: sourceCode.getText(node.right) };
};

// `typeof` results that have a ts-pattern wildcard; `object`, `function` and `undefined` do not.
const typeofPatterns: Record<string, string> = {
  bigint: "P.bigint",
  boolean: "P.boolean",
  number: "P.number",
  string: "P.string",
  symbol: "P.symbol"
};

// `typeof error.code === "string"` (or the reverse) → { key: "code", subject: "error", pattern: "P.string" }
// `!==` is skipped: a negated check is not the shape `isMatching` states.
const typeofCheck = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }): Nullable<PatternCheck> => {
  if (node.type !== "BinaryExpression" || node.operator !== "===") {
    return null;
  }
  const typeofSide = [node.left, node.right].find(
    (side) => side.type === "UnaryExpression" && side.operator === "typeof"
  );
  const typeName = staticKey(typeofSide === node.left ? node.right : node.left);
  const pattern = typeName === null ? undefined : typeofPatterns[typeName];

  if (
    typeofSide?.type !== "UnaryExpression" ||
    typeofSide.argument.type !== "MemberExpression" ||
    pattern === undefined
  ) {
    return null;
  }
  const { computed, object, property } = typeofSide.argument;
  const key = computed ? staticKey(property) : identifierName(property);

  return key === null ? null : { key, pattern, subject: sourceCode.getText(object) };
};

const sharesCheck = ({
  inChecks,
  typeofChecks
}: {
  inChecks: KeyCheck[];
  typeofChecks: PatternCheck[];
}): Nullable<PatternCheck> =>
  typeofChecks.find(({ key, subject }) =>
    inChecks.some((checked) => key === checked.key && subject === checked.subject)
  ) ?? null;

/**
 * `"code" in error && typeof error.code === "string"` is a shape check written by hand;
 * ts-pattern's `isMatching({ code: P.string }, error)` states it once and narrows the value.
 * Report only: the pattern has to be built from what the conditions mean.
 */
export const preferIsMatching = defineRule({
  create(context) {
    const { sourceCode } = context;
    const nested = new WeakSet<Node>();

    return {
      LogicalExpression(node) {
        if (node.operator !== "&&" || nested.has(node)) {
          return;
        }
        const operands = flattenAnd(node);

        for (const operand of operands) {
          nested.add(operand);
        }
        for (const link of [node.left, node.right]) {
          nested.add(link);
        }
        const found = sharesCheck({
          inChecks: operands.flatMap((operand) => inCheck({ node: operand, sourceCode }) ?? []),
          typeofChecks: operands.flatMap((operand) => typeofCheck({ node: operand, sourceCode }) ?? [])
        });

        if (found) {
          context.report({ data: found, messageId: "useIsMatching", node });
        }
      }
    };
  },
  meta: {
    docs: {
      description: "Use ts-pattern `isMatching` instead of `in` plus `typeof` checks on the same key."
    },
    messages: {
      useIsMatching:
        'Checking `"{{key}}" in {{subject}}` and `typeof {{subject}}.{{key}}` by hand — use ts-pattern `isMatching({ {{key}}: {{pattern}} }, {{subject}})`.'
    },
    schema: [],
    type: "suggestion"
  }
});
