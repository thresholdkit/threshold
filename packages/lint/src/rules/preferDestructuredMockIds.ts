import { defineRule, type ESTree, type Fix } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { MINUS_ONE, MINUS_THREE, MINUS_TWO, ONE, ZERO } from "../constants.js";

type Node = ESTree.Node;

const singular = (plural: string): string => {
  if (plural.endsWith("ies")) {
    return `${plural.slice(ZERO, MINUS_THREE)}y`;
  }

  if (/(?:s|x|ch|sh)es$/.test(plural)) {
    return plural.slice(ZERO, MINUS_TWO);
  }

  if (/[^s]s$/.test(plural)) {
    return plural.slice(ZERO, MINUS_ONE);
  }

  return plural;
};

// `mockProjects[0].id` / `mockProjects[0]!.id` → { array: "mockProjects", index: 0, field: "id" }.
const asIndexedMockRead = (
  node: ESTree.MemberExpression
): Nullable<{ array: string; index: number; field: string }> => {
  if (node.computed || node.property.type !== "Identifier") {
    return null;
  }
  const element = node.object.type === "TSNonNullExpression" ? node.object.expression : node.object;

  if (
    element.type !== "MemberExpression" ||
    !element.computed ||
    element.object.type !== "Identifier" ||
    !/^mock[A-Z]/.test(element.object.name) ||
    element.property.type !== "Literal" ||
    typeof element.property.value !== "number"
  ) {
    return null;
  }

  return { array: element.object.name, field: node.property.name, index: element.property.value };
};

const topLevelStatement = (node: Node): Node => {
  let current = node;

  while (current.parent && current.parent.type !== "Program") {
    current = current.parent;
  }

  return current;
};

export const preferDestructuredMockIds = defineRule({
  create(context) {
    const { sourceCode } = context;
    const reads: { node: ESTree.MemberExpression; array: string; index: number; field: string }[] = [];

    return {
      MemberExpression(node) {
        const read = asIndexedMockRead(node);

        if (read) {
          reads.push({ node, ...read });
        }
      },
      "Program:exit"(program: ESTree.Program) {
        const groups = Map.groupBy(reads, ({ array, index, field }) => `${array}[${index}].${field}`);

        for (const group of groups.values()) {
          const [first] = group;

          if (!first) {
            continue;
          }
          const { array, index, field } = first;

          // Only `[0].id` gets a name we can derive; later elements need one that says which they are.
          if (index !== ZERO || field !== "id") {
            for (const { node } of group) {
              // `const nightDriverIdMock = mockDrivers[1].id;` already names it: destructure in place.
              const declarator = node.parent;
              const isNamedConst =
                declarator.type === "VariableDeclarator" &&
                declarator.init === node &&
                declarator.id.type === "Identifier" &&
                declarator.parent.type === "VariableDeclaration" &&
                declarator.parent.kind === "const" &&
                declarator.parent.declarations.length === ONE;
              const holes = ", ".repeat(index);
              context.report({
                data: { array, index: String(index) },
                fix: isNamedConst
                  ? (fixer) =>
                      fixer.replaceText(
                        declarator,
                        `[${holes}{ ${field}: ${sourceCode.getText(declarator.id)} }] = ${array}`
                      )
                  : undefined,
                messageId: "destructureNamed",
                node
              });
            }
            continue;
          }
          const name = `${singular(array.slice("mock".length)).replace(/^./, (c) => c.toLowerCase())}IdMock`;
          // Taken anywhere in the file: a module-level clash, or a nested one that would shadow it.
          const existing = sourceCode.scopeManager.scopes.some(({ variables }) =>
            variables.some((variable) => variable.name === name)
          );
          const declaredHere = program.body.find((statement) => {
            const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;

            return (
              declaration?.type === "VariableDeclaration" &&
              declaration.declarations.some((d) => d.id.type === "Identifier" && d.id.name === array)
            );
          });
          const lastImport = program.body.findLast((statement) => statement.type === "ImportDeclaration");
          const anchor = declaredHere ?? lastImport;
          // The new const has to come after `array` exists and before every read.
          const isSafe =
            !existing &&
            anchor !== undefined &&
            group.every(({ node }) => node.start > anchor.end || topLevelStatement(node) !== anchor);
          const fix =
            anchor && isSafe
              ? (
                  fixer: Parameters<NonNullable<Parameters<typeof context.report>[typeof ZERO]["fix"]>>[typeof ZERO]
                ) => {
                  const fixes: Fix[] = group.map(({ node }) => fixer.replaceText(node, name));
                  fixes.push(fixer.insertTextAfter(anchor, `\n\nconst [{ id: ${name} }] = ${array};`));

                  return fixes;
                }
              : undefined;
          group.forEach(({ node }, position) => {
            context.report({
              data: { array, field, index: String(index), name },
              fix: position === ZERO ? fix : undefined,
              messageId: "destructure",
              node
            });
          });
        }
      }
    };
  },
  meta: {
    docs: {
      description:
        "Destructure ids from mock arrays once (`const [{ id: projectIdMock }] = mockProjects`) instead of indexing."
    },
    fixable: "code",
    messages: {
      destructure:
        "Destructure this once — `const [{ {{field}}: {{name}} }] = {{array}};` — instead of indexing `{{array}}[{{index}}]`.",
      destructureNamed:
        "Destructure `{{array}}[{{index}}]` once into a named const (e.g. `const [, { id: nightDriverIdMock }] = {{array}};`) instead of indexing."
    },
    schema: [],
    type: "suggestion"
  }
});
