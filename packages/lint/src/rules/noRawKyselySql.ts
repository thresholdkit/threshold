import { defineRule, type ESTree, type SourceCode } from "vite-plus/lint/plugins";

const isKyselySqlImport = ({
  identifier,
  sourceCode,
  namespace
}: {
  identifier: ESTree.IdentifierReference;
  sourceCode: SourceCode;
  namespace: boolean;
}) => {
  const reference = sourceCode.getScope(identifier).references.find((entry) => entry.identifier === identifier);

  return (
    reference?.resolved?.defs.some(({ type, node, parent }) => {
      if (type !== "ImportBinding" || parent?.type !== "ImportDeclaration" || parent.source.value !== "kysely") {
        return false;
      }

      if (namespace) {
        return node.type === "ImportNamespaceSpecifier";
      }

      if (node.type !== "ImportSpecifier") {
        return false;
      }

      return node.imported.type === "Identifier" ? node.imported.name === "sql" : node.imported.value === "sql";
    }) ?? false
  );
};

const isKyselySqlExpression = ({
  expression,
  sourceCode
}: {
  expression: ESTree.Expression;
  sourceCode: SourceCode;
}) => {
  if (expression.type === "Identifier") {
    return isKyselySqlImport({ identifier: expression, namespace: false, sourceCode });
  }

  return (
    expression.type === "MemberExpression" &&
    expression.object.type === "Identifier" &&
    !expression.computed &&
    expression.property.type === "Identifier" &&
    expression.property.name === "sql" &&
    isKyselySqlImport({ identifier: expression.object, namespace: true, sourceCode })
  );
};

// Package and app source must use builders/helpers: both sql tags and all sql.raw calls are
// prohibited, including constant strings. sql.ref and sql.val remain supported.
// Migrations, tests, benchmarks and expression helpers (`/expressions/` directories) are exempt.
// An `apps` or `packages` folder counts at any depth, so a nested repository layout is guarded too.
const isGuardedSource = (filename: string): boolean =>
  /(?:^|\/)(?:packages|apps)\/[^/]+\/src\/(?:.+\/)?[^/]+\.[cm]?[jt]sx?$/.test(filename) &&
  !/\/(?:migrations|expressions)\//.test(filename) &&
  !/\.(?:test|benchmark)\.[cm]?[jt]sx?$/.test(filename);

export default defineRule({
  create(context) {
    const filename = context.filename.replaceAll("\\", "/");

    if (!isGuardedSource(filename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const { callee } = node;

        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          callee.property.name === "raw" &&
          isKyselySqlExpression({ expression: callee.object, sourceCode: context.sourceCode })
        ) {
          context.report({ messageId: "useBuilder", node });
        }
      },
      TaggedTemplateExpression(node) {
        if (isKyselySqlExpression({ expression: node.tag, sourceCode: context.sourceCode })) {
          context.report({ messageId: "useBuilder", node });
        }
      }
    };
  },
  meta: {
    messages: {
      useBuilder:
        "Use Kysely builders or existing expression helpers instead of raw sql in package and app source. Move unsupported SQL into a small shared helper."
    },
    schema: [],
    type: "problem"
  }
});
