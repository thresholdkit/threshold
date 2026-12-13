import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { ONE, TWO, ZERO } from "../constants.js";
import { isGeneratedOrVendor } from "../utils/ast.js";

type Node = ESTree.Node;

const COMPARISONS = new Set(["===", "!==", "==", "!="]);

// `Omit<T, "a">`, `Record<"a" | "b", V>`: a literal passed to a generic names keys, not values.
const isTypeArgument = (node: Node): boolean => {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "TSTypeParameterInstantiation") {
      return true;
    }

    if (current.type === "TSTypeAliasDeclaration" || current.type === "TSInterfaceDeclaration") {
      return false;
    }
  }

  return false;
};

// `{ load: "load" } as const` is the declaration the rule asks for, so its values don't count.
const isConstObjectValue = (node: Node): boolean => {
  const property = node.parent;

  if (property?.type !== "Property" || property.value !== node) {
    return false;
  }
  const object = property.parent;
  const holder = object.parent;

  return (
    holder?.type === "TSAsExpression" &&
    holder.typeAnnotation.type === "TSTypeReference" &&
    holder.typeAnnotation.typeName.type === "Identifier" &&
    holder.typeAnnotation.typeName.name === "const"
  );
};

// Where a string stands for one member of a literal type: compared against, a switch case, or a
// field of an object (a message, a ts-pattern pattern).
const isValueUse = (node: Node): boolean => {
  const { parent } = node;

  if (!parent) {
    return false;
  }

  if (parent.type === "BinaryExpression") {
    return COMPARISONS.has(parent.operator);
  }

  if (parent.type === "SwitchCase") {
    return parent.test === node;
  }

  if (parent.type === "Property") {
    return parent.value === node && !isConstObjectValue(node);
  }

  return false;
};

// `bright-red` → `brightRed`, the key shape the repo's const objects use.
const toKey = (value: string): string => {
  const key = value.replace(/[^A-Za-z0-9_$]+(?<next>.)?/g, (_, next: string | undefined) =>
    next ? next.toUpperCase() : ""
  );

  return /^[A-Za-z_$]/.test(key) ? key : "value";
};

export const preferConstForLiteralTypes = defineRule({
  create(context) {
    const types = new Map<string, Node>();
    const values = new Map<string, Node>();
    const lineOf = (node: Node): number => context.sourceCode.getLocFromIndex(node.start).line;

    return {
      Literal(node) {
        if (typeof node.value !== "string" || values.has(node.value) || !isValueUse(node)) {
          return;
        }
        values.set(node.value, node);
      },
      "Program:exit"() {
        for (const [value, typeNode] of types) {
          const use = values.get(value);

          if (!use) {
            continue;
          }
          const key = toKey(value);
          context.report({
            data: { key, line: String(lineOf(use)), value },
            messageId: "inlineLiteral",
            node: typeNode
          });
        }
      },
      TSLiteralType(node) {
        const { literal } = node;

        if (literal.type !== "Literal" || typeof literal.value !== "string") {
          return;
        }

        if (isTypeArgument(node) || types.has(literal.value)) {
          return;
        }
        types.set(literal.value, node);
      }
    };
  },
  meta: {
    docs: {
      description:
        "A string literal type that the same file also writes as a value is declared once, in an `as const` object, and typed with `typeof`."
    },
    messages: {
      inlineLiteral:
        'The type `"{{value}}"` is also written as a value (line {{line}}). Declare it once in an `as const` object (`const kinds = { {{key}}: "{{value}}" } as const`) and use `typeof kinds.{{key}}` here and `kinds.{{key}}` in the code.'
    },
    schema: [],
    type: "suggestion"
  }
});

const stringLiteralMembers = (node: ESTree.TSTypeAliasDeclaration): Nullable<string[]> => {
  const { typeAnnotation } = node;

  if (typeAnnotation.type !== "TSUnionType") {
    return null;
  }
  const values: string[] = [];

  for (const member of typeAnnotation.types) {
    if (member.type !== "TSLiteralType") {
      return null;
    }
    const { literal } = member;

    if (literal.type !== "Literal" || typeof literal.value !== "string") {
      return null;
    }
    values.push(literal.value);
  }

  return values;
};

const lowerFirst = (name: string): string => name.charAt(ZERO).toLowerCase() + name.slice(ONE);

// `const colorTarget = { fg: "fg", bg: "bg" } as const;` plus the type read back from it.
const constDeclaration = ({ name, values }: { name: string; values: string[] }): Nullable<string> => {
  const keys = values.map(toKey);

  if (new Set(keys).size !== keys.length) {
    return null;
  }
  const constName = lowerFirst(name);
  const entries = values.map((value, index) => `${keys[index]}: ${JSON.stringify(value)}`);

  return `const ${constName} = { ${entries.join(", ")} } as const;\ntype ${name} = (typeof ${constName})[keyof typeof ${constName}];`;
};

export const noLiteralUnionType = defineRule({
  create(context) {
    if (isGeneratedOrVendor(context.filename) || context.filename.endsWith(".d.ts")) {
      return {};
    }
    const { sourceCode } = context;

    return {
      TSTypeAliasDeclaration(node) {
        const values = stringLiteralMembers(node);

        if (!values || values.length < TWO || node.typeParameters) {
          return;
        }
        const { name } = node.id;
        const constName = lowerFirst(name);
        const declaration = constDeclaration({ name, values });
        const isFree = !new RegExp(`\\b${constName}\\b`).test(sourceCode.text);
        const holder = node.parent.type === "ExportNamedDeclaration" ? node.parent : node;
        const prefix = holder === node ? "" : "export ";
        context.report({
          data: { constName, key: toKey(values[ZERO] ?? ""), name },
          messageId: "literalUnion",
          node,
          ...(declaration &&
            isFree &&
            constName !== name && {
              fix: (fixer) =>
                fixer.replaceText(
                  holder,
                  declaration
                    .split("\n")
                    .map((line) => `${prefix}${line}`)
                    .join("\n")
                )
            })
        });
      }
    };
  },
  meta: {
    docs: {
      description:
        'A union of string literals (`type ColorTarget = "fg" | "bg"`) is declared as an `as const` object, with the type derived from it.'
    },
    fixable: "code",
    messages: {
      literalUnion:
        "`{{name}}` is a hand-written union of string literals. Declare the values once in an `as const` object and derive the type from it, so code can use `{{constName}}.{{key}}` instead of retyping the string."
    },
    schema: [],
    type: "suggestion"
  }
});
