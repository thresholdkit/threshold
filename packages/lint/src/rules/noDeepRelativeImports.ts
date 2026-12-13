import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { ONE, ZERO } from "../constants.js";

const DEEP_RELATIVE = /^(?:\.\.\/){3,}/;

// Directory the nearest tsconfig maps `@/*` to (for example `src`), or null when there's no alias.
const aliasRoots = new Map<string, Nullable<string>>();

const findAliasRoot = (fromDir: string): Nullable<string> => {
  for (let dir = fromDir; dir !== dirname(dir); dir = dirname(dir)) {
    const cached = aliasRoots.get(dir);

    if (cached !== undefined) {
      return cached;
    }
    const tsconfig = join(dir, "tsconfig.json");

    if (!existsSync(tsconfig)) {
      continue;
    }
    const target = /"@\/\*"\s*:\s*\[\s*"\.\/(?<target>[^"*]*)\*"/.exec(readFileSync(tsconfig, "utf8"))?.[ONE];
    const root = target === undefined ? null : resolve(dir, target);
    aliasRoots.set(dir, root);

    return root;
  }

  return null;
};

const findPackageRoot = (fromDir: string): Nullable<string> => {
  for (let dir = fromDir; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) {
      return dir;
    }
  }

  return null;
};

type ModuleSource = ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration;

export const noDeepRelativeImports = defineRule({
  create(context) {
    const check = (node: ModuleSource): void => {
      const source = node.source?.value;

      if (typeof source !== "string" || !DEEP_RELATIVE.test(source) || !node.source) {
        return;
      }
      const levels = String(source.match(/\.\.\//g)?.length ?? ZERO);
      const fileDir = dirname(context.filename);
      const root = findAliasRoot(fileDir);
      const target = resolve(fileDir, source);

      const packageRoot = findPackageRoot(fileDir);
      const leavesPackage = !packageRoot || !(target + sep).startsWith(packageRoot + sep);

      if (leavesPackage) {
        context.report({ data: { levels }, messageId: "crossPackage", node: node.source });

        return;
      }

      // The alias can't reach it (no alias, or the target sits outside the aliased tree, like `package.json`).
      if (!root || !(target + sep).startsWith(root + sep)) {
        return;
      }
      const alias = `@/${relative(root, target).split(sep).join("/")}`;
      const quote = context.sourceCode.getText(node.source).at(ZERO) ?? '"';
      const literal = node.source;
      context.report({
        data: { alias, levels },
        fix: (fixer) => fixer.replaceText(literal, `${quote}${alias}${quote}`),
        messageId: "useAlias",
        node: literal
      });
    };

    return {
      ExportAllDeclaration: check,
      ExportNamedDeclaration: check,
      ImportDeclaration: check
    };
  },
  meta: {
    docs: {
      description: "Import through the `@/` alias instead of climbing three or more directories."
    },
    fixable: "code",
    messages: {
      crossPackage:
        "This climbs {{levels}} directories out of the package — import it through the package's name instead.",
      useAlias: "Use `{{alias}}` instead of climbing {{levels}} directories."
    },
    schema: [],
    type: "suggestion"
  }
});
