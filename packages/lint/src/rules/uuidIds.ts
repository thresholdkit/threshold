import { defineRule } from "vite-plus/lint/plugins";

import { isMigrationFile } from "../utils/migrationFile.js";

const charIdTypes = new Set(["varchar(26)", "char(26)"]);
const ulidName = /ulid/i;

export const uuidIds = defineRule({
  create(context) {
    if (!isMigrationFile(context.filename)) {
      return {};
    }

    return {
      Identifier(node) {
        if (ulidName.test(node.name)) {
          context.report({ messageId: "useUuid", node });
        }
      },
      Literal(node) {
        if (typeof node.value === "string" && charIdTypes.has(node.value)) {
          context.report({ messageId: "useUuid", node });
        }
      }
    };
  },
  meta: {
    messages: {
      useUuid:
        "Use uuid ids (native uuid column with gen_random_uuid()); varchar(26), char(26) and ulid ids are not allowed."
    },
    schema: [],
    type: "problem"
  }
});
