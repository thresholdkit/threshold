import type { Nullable } from "@thresholdkit/utilities";

import { defineRule, type ESTree, type Fixer, type Scope, type SourceCode } from "vite-plus/lint/plugins";

type Node = ESTree.Node;

const UTILITIES_PACKAGE = "@thresholdkit/utilities";
const ALIAS = "Nullable";

// `type Nullable<Value> = Value | null` is where the alias itself is written, so it is not reported.
const isAliasBody = (node: ESTree.TSUnionType): boolean => {
  const { parent } = node;

  return parent.type === "TSTypeAliasDeclaration" && parent.typeAnnotation === node && parent.id.name === ALIAS;
};

const isAliasImport = (node: Node): boolean =>
  node.type === "ImportSpecifier" &&
  node.imported.type === "Identifier" &&
  node.imported.name === ALIAS &&
  node.parent.type === "ImportDeclaration" &&
  node.parent.source.value === UTILITIES_PACKAGE;

// Whether `Nullable` means the one of the utilities where the union stands: another type can have the name, in the file
// or around the union. The fix never adds an import.
const seesAlias = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }): boolean => {
  for (let scope: Nullable<Scope> = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(ALIAS);

    if (variable) {
      return variable.defs.some((definition) => isAliasImport(definition.node));
    }
  }

  return false;
};

// A comment inside the union would be lost when its text is rewritten.
const hasCommentInside = ({
  node,
  tokensAndComments
}: {
  node: Node;
  tokensAndComments: { end: number; start: number; type: string }[];
}): boolean =>
  tokensAndComments.some(
    ({ end, start, type }) => start >= node.start && end <= node.end && (type === "Line" || type === "Block")
  );

// Types that take a `|` after them as their own. Their text comes without the parentheses that were around them.
const OPEN_ENDED_TYPES: ReadonlySet<Node["type"]> = new Set([
  "TSConditionalType",
  "TSConstructorType",
  "TSFunctionType",
  "TSInferType"
]);

// `T | null` → `Nullable<T>`; `T | null | undefined` → `Nullable<T | undefined>`. Members keep their source order.
const nullableText = ({ node, getText }: { node: ESTree.TSUnionType; getText: (node: Node) => string }): string => {
  const members = node.types.filter((member) => member.type !== "TSNullKeyword");
  const texts = members.map((member) =>
    members.length > 1 && OPEN_ENDED_TYPES.has(member.type) ? `(${getText(member)})` : getText(member)
  );

  return `${ALIAS}<${texts.join(" | ")}>`;
};

export const preferNullable = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      TSUnionType(node) {
        if (!node.types.some((member) => member.type === "TSNullKeyword") || isAliasBody(node)) {
          return;
        }
        const fixable =
          node.types.some((member) => member.type !== "TSNullKeyword") &&
          seesAlias({ node, sourceCode }) &&
          !hasCommentInside({ node, tokensAndComments: sourceCode.tokensAndComments });
        const fix = fixable
          ? (fixer: Fixer) =>
              fixer.replaceText(node, nullableText({ getText: (member) => sourceCode.getText(member), node }))
          : undefined;
        context.report({ fix, messageId: "useNullable", node });
      }
    };
  },
  meta: {
    docs: {
      description: "Use `Nullable<T>` from `@thresholdkit/utilities` instead of a union with `null`."
    },
    fixable: "code",
    messages: {
      useNullable:
        "Write `Nullable<T>` from `@thresholdkit/utilities` instead of a union with `null`, so the nullable type reads the same everywhere."
    },
    schema: [],
    type: "suggestion"
  }
});
