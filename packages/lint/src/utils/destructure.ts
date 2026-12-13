import type { ESTree, Reference, Scope, SourceCode, Variable } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { ONE, ZERO } from "../constants.js";

type Node = ESTree.Node;
type Range = [number, number];

export type DestructurePlan = {
  // Field names to destructure from the narrowed value, in first-use order.
  names: string[];
  // `run.finishedAt` → `finishedAt`.
  replacements: { range: Range; text: string }[];
};

export const collectReferences = (scope: Scope): Reference[] => [
  ...scope.references,
  ...scope.childScopes.flatMap(collectReferences)
];

const collectScopes = (scope: Scope): Scope[] => [scope, ...scope.childScopes.flatMap(collectScopes)];

const isWithin = ({ node, range }: { node: Node; range: Range }): boolean =>
  node.start >= range[ZERO] && node.end <= range[ONE];

// `run.x` read as a value — not `run.x = …`, `run.x++`, `delete run.x`, or `run.x()` (loses `this`).
const asFieldRead = (identifier: Node): Nullable<ESTree.MemberExpression> => {
  const member = identifier.parent;

  if (
    member?.type !== "MemberExpression" ||
    member.object !== identifier ||
    member.computed ||
    member.property.type !== "Identifier"
  ) {
    return null;
  }
  const { parent } = member;
  const isWrite =
    (parent.type === "AssignmentExpression" && parent.left === member) ||
    parent.type === "UpdateExpression" ||
    (parent.type === "UnaryExpression" && parent.operator === "delete") ||
    (parent.type === "CallExpression" && parent.callee === member);

  return isWrite ? null : member;
};

export const referencesTo = ({
  scope,
  variable,
  range
}: {
  scope: Scope;
  variable: Variable;
  range: Range;
}): Reference[] =>
  collectReferences(scope).filter(
    ({ resolved, identifier }) => resolved === variable && isWithin({ node: identifier, range })
  );

// Plans turning every `variable.field` read inside `range` into a destructured `field`. Other uses
// (the value passed on whole) are left alone. Null when a new local would collide with a name
// already used or declared there.
export const planDestructure = ({
  scope,
  variable,
  range
}: {
  scope: Scope;
  variable: Variable;
  range: Range;
}): Nullable<DestructurePlan> => {
  const fieldReads = referencesTo({ range, scope, variable })
    .map(({ identifier }) => asFieldRead(identifier))
    .filter((member) => member !== null);
  const names = [...new Set(fieldReads.map(({ property }) => (property as ESTree.IdentifierName).name))];
  const scopesInRange = collectScopes(scope).filter(({ block }) => isWithin({ node: block, range }));
  const isTaken = (name: string): boolean =>
    collectReferences(scope).some(
      ({ identifier }) => identifier.name === name && isWithin({ node: identifier, range })
    ) || scopesInRange.some(({ variables }) => variables.some((declared) => declared.name === name));

  if (names.some(isTaken)) {
    return null;
  }

  return {
    names,
    replacements: fieldReads.map((member) => ({
      range: [member.start, member.end],
      text: (member.property as ESTree.IdentifierName).name
    }))
  };
};

export const applyReplacements = ({
  sourceCode,
  node,
  replacements
}: {
  sourceCode: SourceCode;
  node: Node;
  replacements: DestructurePlan["replacements"];
}): string => {
  let text = sourceCode.getText(node);

  for (const { range, text: replacement } of replacements.toSorted((a, b) => b.range[ZERO] - a.range[ZERO])) {
    text = text.slice(ZERO, range[ZERO] - node.start) + replacement + text.slice(range[ONE] - node.start);
  }

  return text;
};
