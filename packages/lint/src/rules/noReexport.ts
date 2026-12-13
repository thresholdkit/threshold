import { defineRule } from "vite-plus/lint/plugins";

// Packages keep their published entry barrels, so this only covers apps.
const APP_FILE = /\/apps\/[^/]+\//;

export default defineRule({
  create(context) {
    if (!APP_FILE.test(context.filename.replaceAll("\\", "/"))) {
      return {};
    }

    return {
      ExportAllDeclaration(node) {
        context.report({ messageId: "noReexport", node });
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          context.report({ messageId: "noReexport", node });
        }
      }
    };
  },
  meta: {
    messages: {
      noReexport:
        "Import from the module that defines it instead of re-exporting; barrel and re-export files are not allowed."
    },
    schema: [],
    type: "suggestion"
  }
});
