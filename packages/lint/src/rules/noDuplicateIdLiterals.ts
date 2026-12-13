import { defineRule } from "vite-plus/lint/plugins";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const noDuplicateIdLiterals = defineRule({
  create(context) {
    const firstSeen = new Map<string, number>();

    return {
      Literal(node) {
        if (typeof node.value !== "string" || !UUID.test(node.value)) {
          return;
        }
        const { line } = context.sourceCode.getLocFromIndex(node.start);
        const first = firstSeen.get(node.value);

        if (first === undefined) {
          firstSeen.set(node.value, line);

          return;
        }
        context.report({
          data: { id: node.value, line: String(first) },
          messageId: "duplicate",
          node
        });
      }
    };
  },
  meta: {
    docs: { description: "Declare an id literal once per file instead of retyping it." },
    messages: {
      duplicate:
        'Id "{{id}}" is already written on line {{line}} — reference it (a const, or the fixture\'s `.id`) instead of retyping it.'
    },
    schema: [],
    type: "suggestion"
  }
});
