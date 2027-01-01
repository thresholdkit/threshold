import { defineRule, type ESTree, type Fixer } from "vite-plus/lint/plugins";

type Node = ESTree.Node;

const UTILITIES_PACKAGE = "@thresholdkit/utilities";
const ALIAS = "Nullable";

// `type Nullable<Value> = Value | null` is where the alias itself is written, so it is not reported.
const isAliasBody = (node: ESTree.TSUnionType): boolean => {
  const { parent } = node;

  return parent.type === "TSTypeAliasDeclaration" && parent.typeAnnotation === node && parent.id.name === ALIAS;
};

// The fix only adds members to an existing import; it never adds an import.
const importsAlias = (program: ESTree.Program): boolean =>
  program.body.some(
    (statement) =>
      statement.type === "ImportDeclaration" &&
      statement.source.value === UTILITIES_PACKAGE &&
      statement.specifiers.some((specifier) => specifier.type === "ImportSpecifier" && specifier.local.name === ALIAS)
  );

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
  "TSFunctionType"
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
    const canFix = importsAlias(sourceCode.ast);

    return {
      TSUnionType(node) {
        if (!node.types.some((member) => member.type === "TSNullKeyword") || isAliasBody(node)) {
          return;
        }
        const fixable = canFix && !hasCommentInside({ node, tokensAndComments: sourceCode.tokensAndComments });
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
