import type { Nullable } from "@thresholdkit/utilities";

import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { calleeName, childNodes, isFunction } from "../utils/ast";

const outputCalls = new Set(["select", "selectNoFrom", "returning"]);

// The column names of a query given to one of these become keys of the result, although an alias surrounds it.
const nestingCalls = new Set(["jsonArrayFrom", "jsonObjectFrom"]);

// These run the query, so TypeScript reads its names wherever the call stands.
const executingCalls = new Set(["execute", "executeTakeFirst", "executeTakeFirstOrThrow", "stream"]);

// Only SQL reads the column names of a query or object given to one of these.
const sqlOnlyCalls = new Set([
  "crossJoin",
  "crossJoinLateral",
  "exists",
  "expression",
  "fullJoin",
  "groupBy",
  "having",
  "havingRef",
  "innerJoin",
  "innerJoinLateral",
  "leftJoin",
  "leftJoinLateral",
  "notExists",
  "orderBy",
  "rightJoin",
  "selectFrom",
  "using",
  "where",
  "whereRef",
  "with",
  "withRecursive"
]);

// Other APIs share these names (`Object.values`, `map.set`, `Array.from`), so the receiver has to show the statement.
const statementCalls: Record<string, string[]> = {
  from: ["updateTable"],
  set: ["updateTable"],
  values: ["insertInto", "mergeInto", "replaceInto"]
};

// A dotted column reference with an optional alias. Selectors of other libraries, such as `.menu_item`, do not match.
const columnReference = /^(?:\w+\.){0,2}(?<column>\w+)(?: as (?<alias>\w+))?$/;

const toCamelCase = (name: string) => {
  // `ROLE_ID` has no case to keep.
  const cased = name === name.toUpperCase() ? name.toLowerCase() : name;
  const joined = cased
    .replaceAll(/^_+|_+$/g, "")
    .replaceAll(/_+(?<first>\w)/g, (_match, first: string) => first.toUpperCase());

  return `${joined.charAt(0).toLowerCase()}${joined.slice(1)}`;
};

const stringValue = (node: Nullable<ESTree.Node> | undefined) =>
  node?.type === "Literal" && typeof node.value === "string" ? node.value : null;

type Property = Extract<ESTree.ObjectExpression["properties"][number], { type: "Property" }>;

const keyName = ({ computed, key }: Property) => (!computed && key.type === "Identifier" ? key.name : stringValue(key));

const receiverCalls = ({ callee }: ESTree.CallExpression): string[] => {
  if (callee.type !== "MemberExpression" || callee.object.type !== "CallExpression") {
    return [];
  }
  const name = calleeName(callee.object);

  return [...(name === null ? [] : [name]), ...receiverCalls(callee.object)];
};

const isSqlOnlyCall = (call: ESTree.CallExpression) => {
  const name = calleeName(call);

  if (name === null) {
    return false;
  }

  // `on` of an event emitter takes two arguments; a join condition takes one or three.
  if (name === "on") {
    return call.arguments.length !== 2;
  }

  if (Object.hasOwn(statementCalls, name)) {
    return receiverCalls(call).some((receiver) => statementCalls[name]?.includes(receiver));
  }

  // `match(…).with(…)` of ts-pattern is not a common table expression.
  return sqlOnlyCalls.has(name) && !receiverCalls(call).includes("match");
};

// The query on the right of `eb(column, "in", query)`, in a helper that a filter calls later.
const isComparedOperand = ({ call, node }: { call: ESTree.CallExpression; node: ESTree.Node }) =>
  call.callee.type === "Identifier" && call.arguments[2] === node && stringValue(call.arguments[1]) !== null;

// `nested` says that the names inside `node` reach the result even below an alias.
const isReadBySqlOnly = ({ node, nested }: { node: ESTree.Node; nested: boolean }): boolean => {
  const { parent } = node;
  const isExecuted = node.type === "CallExpression" && executingCalls.has(calleeName(node) ?? "");

  if (isExecuted || !parent || parent.type === "Program") {
    return false;
  }

  if (parent.type === "CallExpression" && parent.callee !== node) {
    const parentName = calleeName(parent) ?? "";

    // `array(query)` answers plain values. Their column name is read only as a key of a JSON query around it.
    if (parentName === "array" && !nested) {
      return true;
    }

    return (
      isSqlOnlyCall(parent) ||
      isComparedOperand({ call: parent, node }) ||
      isReadBySqlOnly({ nested: nested || nestingCalls.has(parentName), node: parent })
    );
  }

  // A scalar subquery: its value takes the alias, so its own column name is never read.
  const isAliased =
    parent.type === "MemberExpression" &&
    parent.object === node &&
    parent.property.type === "Identifier" &&
    parent.property.name === "as";

  return (isAliased && !nested) || isReadBySqlOnly({ nested, node: parent });
};

const returnedValues = (node: ESTree.Node): ESTree.Node[] => {
  if (node.type === "ReturnStatement") {
    return node.argument ? [node.argument] : [];
  }

  return isFunction(node) ? [] : childNodes(node).flatMap(returnedValues);
};

const selectedEntries = (node: ESTree.Node): ESTree.Node[] => {
  if (node.type === "ArrayExpression") {
    return node.elements.flatMap((element) => (element ? selectedEntries(element) : []));
  }

  if (node.type === "ConditionalExpression") {
    return [node.consequent, node.alternate].flatMap(selectedEntries);
  }

  if (!isFunction(node)) {
    return [node];
  }
  const { body } = node;

  if (!body) {
    return [];
  }

  return (body.type === "BlockStatement" ? returnedValues(body) : [body]).flatMap(selectedEntries);
};

export const camelCaseSelects = defineRule({
  create(context) {
    if (/\/migrations\//.test(context.filename.replaceAll("\\", "/"))) {
      return {};
    }

    const reportAlias = ({ name, node }: { name: Nullable<string>; node: ESTree.Node }) => {
      if (name && (name.includes("_") || /^[A-Z]/.test(name))) {
        context.report({ data: { alias: toCamelCase(name), name }, messageId: "camelCaseName", node });
      }
    };

    const checkEntry = (entry: ESTree.Node) => {
      if (entry.type === "CallExpression" && calleeName(entry) === "as") {
        reportAlias({ name: stringValue(entry.arguments[0]), node: entry });

        return;
      }
      const reference = stringValue(entry);
      const { alias, column } = reference?.match(columnReference)?.groups ?? {};

      if (alias) {
        reportAlias({ name: alias, node: entry });

        return;
      }

      // Only an underscore here: a bare `.select("Button")` can belong to another library.
      if (reference && column?.includes("_")) {
        context.report({
          data: { alias: toCamelCase(column), column: reference },
          messageId: "aliasColumn",
          node: entry
        });
      }
    };

    const checkKeys = (call: ESTree.CallExpression) => {
      const [object] = call.arguments;

      if (object?.type !== "ObjectExpression" || isReadBySqlOnly({ nested: true, node: call })) {
        return;
      }

      for (const property of object.properties) {
        if (property.type === "Property") {
          reportAlias({ name: keyName(property), node: property });
        }
      }
    };

    return {
      CallExpression(node) {
        const name = calleeName(node);

        if (name === "jsonBuildObject") {
          checkKeys(node);

          return;
        }
        const { callee } = node;

        if (callee.type !== "MemberExpression" || name === null || !outputCalls.has(name)) {
          return;
        }

        // `P.select("name")` of ts-pattern names a selection, not a column.
        const isPatternSelection = callee.object.type === "Identifier" && callee.object.name === "P";
        const [selection] = node.arguments;

        if (!selection || isPatternSelection || isReadBySqlOnly({ nested: false, node })) {
          return;
        }

        for (const entry of selectedEntries(selection)) {
          checkEntry(entry);
        }
      }
    };
  },
  meta: {
    messages: {
      aliasColumn: 'Select "{{column}}" as "{{alias}}".',
      camelCaseName: 'Name "{{name}}" in camelCase: "{{alias}}".'
    },
    schema: [],
    type: "problem"
  }
});
