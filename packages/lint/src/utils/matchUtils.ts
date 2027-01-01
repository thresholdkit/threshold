import type { Nullable } from "@thresholdkit/utilities";
import type { ESTree, SourceCode } from "vite-plus/lint/plugins";

type Node = ESTree.Node;

export const isMemberChain = (node: Node): boolean =>
  (node.type === "Identifier" && node.name !== "P") ||
  (node.type === "MemberExpression" && !node.computed && isMemberChain(node.object));

// Value sets are module-level `const x = { … } as const` objects (`trackStates`, `lockClasses`), or
// imported ones. A local object or a parameter is not: its members are just values.
// A type check around it, `{ … } as const satisfies X`, changes nothing.
const isAsConstObject = (init: Nullable<Node>): boolean =>
  (init?.type === "TSSatisfiesExpression" && isAsConstObject(init.expression)) ||
  (init?.type === "TSAsExpression" &&
    init.expression.type === "ObjectExpression" &&
    init.typeAnnotation.type === "TSTypeReference" &&
    init.typeAnnotation.typeName.type === "Identifier" &&
    init.typeAnnotation.typeName.name === "const");

// `policies.onStart`, where `policies` is an import or a module-level `as const` object. Only one
// level deep: a deeper chain cannot be told from a property of a variable.
export const isConstantObjectMember = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }): boolean => {
  if (node.type !== "MemberExpression" || node.computed || node.object.type !== "Identifier") {
    return false;
  }
  const { object } = node;
  const variable = sourceCode
    .getScope(object)
    .references.find((reference) => reference.identifier === object)?.resolved;

  return (
    variable?.defs.some(
      ({ type, node: definition, parent }) =>
        type === "ImportBinding" ||
        (variable.scope.block.type === "Program" &&
          type === "Variable" &&
          parent?.type === "VariableDeclaration" &&
          parent.kind === "const" &&
          definition.type === "VariableDeclarator" &&
          isAsConstObject(definition.init))
    ) ?? false
  );
};

export const isRecordKey = (node: Node): boolean =>
  (node.type === "Literal" && (typeof node.value === "string" || typeof node.value === "number")) ||
  (node.type === "MemberExpression" && isMemberChain(node)) ||
  (node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "P" &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "union" &&
    node.arguments.every(isRecordKey));

export const methodName = (call: ESTree.CallExpression): Nullable<string> =>
  call.callee.type === "MemberExpression" && call.callee.property.type === "Identifier"
    ? call.callee.property.name
    : null;

export const isMatchCall = ({ node, matchNames }: { node: Node; matchNames: Set<string> }): boolean =>
  node.type === "CallExpression" && node.callee.type === "Identifier" && matchNames.has(node.callee.name);

// Descends `match(x).with(..).otherwise(..)` from any link to the `match(x)` call at its root.
export const findMatchRoot = ({
  call,
  matchNames
}: {
  call: ESTree.CallExpression;
  matchNames: Set<string>;
}): Nullable<ESTree.CallExpression> => {
  let current: Node = call;

  while (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
    current = current.callee.object;
  }

  return isMatchCall({ matchNames, node: current }) ? (current as ESTree.CallExpression) : null;
};

export const unwrapExpression = (node: Node): Node =>
  node.type === "TSAsExpression" ||
  node.type === "TSSatisfiesExpression" ||
  node.type === "TSNonNullExpression" ||
  node.type === "ParenthesizedExpression"
    ? unwrapExpression(node.expression)
    : node;

// `run` for `match(run)`, `match(run.status)`, and `match([run.status, flag] as const)` → [run, flag].
export const subjectRoots = (node: Node): ESTree.IdentifierReference[] => {
  const expression = unwrapExpression(node);

  if (expression.type === "Identifier") {
    return [expression as ESTree.IdentifierReference];
  }

  if (expression.type === "MemberExpression") {
    return subjectRoots(expression.object);
  }

  if (expression.type === "ArrayExpression") {
    return expression.elements.flatMap((element) =>
      element && element.type !== "SpreadElement" ? subjectRoots(element) : []
    );
  }

  return [];
};

export const trackMatchImports =
  (matchNames: Set<string>) =>
  (node: ESTree.ImportDeclaration): void => {
    if (node.source.value !== "ts-pattern") {
      return;
    }

    for (const specifier of node.specifiers) {
      if (
        specifier.type === "ImportSpecifier" &&
        specifier.imported.type === "Identifier" &&
        specifier.imported.name === "match"
      ) {
        matchNames.add(specifier.local.name);
      }
    }
  };
