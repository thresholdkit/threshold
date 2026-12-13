import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { findDescendant, isFunction } from "../utils/ast";

type Node = ESTree.Node;

const isFixtureFile = (filename: string): boolean =>
  /\/(?:mocks|fixtures|__fixtures__)\//.test(filename) || /\.(?:test|spec|testUtils)\.[cm]?[jt]sx?$/.test(filename);

// Annotations that aren't "the shape of this literal": story config and lookup maps.
const EXEMPT_TYPES = new Set(["Meta", "StoryObj", "Story", "Record", "HttpHandler", "RenderRouteLocation"]);

const annotationName = (annotation: ESTree.TSType): Nullable<string> => {
  if (annotation.type === "TSArrayType") {
    return annotationName(annotation.elementType);
  }

  if (annotation.type !== "TSTypeReference") {
    return null;
  }
  const { typeName } = annotation;

  return typeName.type === "Identifier" ? typeName.name : null;
};

export const preferSatisfiesFixtures = defineRule({
  create(context) {
    if (!isFixtureFile(context.filename)) {
      return {};
    }
    const { sourceCode } = context;

    return {
      VariableDeclarator(node) {
        const { id, init } = node;

        if (id.type !== "Identifier" || !id.typeAnnotation || !init) {
          return;
        }

        if (init.type !== "ObjectExpression" && init.type !== "ArrayExpression") {
          return;
        }

        if (node.parent.type !== "VariableDeclaration" || node.parent.kind !== "const") {
          return;
        }
        const annotation = id.typeAnnotation.typeAnnotation;
        const name = annotationName(annotation);

        if (!name || EXEMPT_TYPES.has(name)) {
          return;
        }

        // Literals carrying callbacks are config or handlers, not fixture data.
        if (findDescendant({ predicate: isFunction, root: init, skip: () => false })) {
          return;
        }
        // `[]`/`{}` would infer `never[]`/`{}`, and `[...a, ...b]` merges existing data — the
        // annotation is what types those, they aren't fixtures.
        const members = init.type === "ArrayExpression" ? init.elements : init.properties;

        if (members.every((member) => member?.type === "SpreadElement")) {
          return;
        }

        const type = sourceCode.getText(annotation);
        context.report({
          data: { type },
          messageId: "useSatisfies",
          node: id.typeAnnotation,
          // A suggestion, not a fix: narrowing an existing fixture can break its consumers (optional
          // fields read off a union, tuple indexes) in ways only the type checker sees.
          suggest: [
            {
              data: { type },
              fix: (fixer) => [
                fixer.remove(id.typeAnnotation as Node),
                fixer.insertTextAfter(init, ` as const satisfies ${type}`)
              ],
              messageId: "applySatisfies"
            }
          ]
        });
      }
    };
  },
  meta: {
    docs: {
      description: "Type mock/fixture literals with `as const satisfies T`, not `: T`."
    },
    hasSuggestions: true,
    messages: {
      applySatisfies: "Switch to `as const satisfies {{type}}` (then type-check its consumers).",
      useSatisfies:
        "`: {{type}}` widens this fixture — use `as const satisfies {{type}}` so it keeps its literal ids and length."
    },
    schema: [],
    type: "suggestion"
  }
});
