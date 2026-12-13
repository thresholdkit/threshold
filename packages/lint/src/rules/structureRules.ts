import { defineRule } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { MINUS_ONE, ONE, TWO, ZERO } from "../constants.js";
import { isGeneratedOrVendor } from "../utils/ast.js";

// A hook or component is a folder named after it, holding its file and its test,
// so nothing sits loose in the `hooks/` or `components/` directory itself. `utils/` may be flat
// (`formatDate.ts`) or one folder per util, so it is not checked.
const MODULE_DIRS = new Set(["hooks", "components"]);
const SOURCE_ROOT = /\/src\//;
const MODULE_FILE = /^(?<stem>.+?)(?:\.(?:test|stories|worker))?\.(?:ts|tsx)$/;

const MODULE_SUBDIRS = new Set([...MODULE_DIRS, "utils", "constants", "types", "schemas", "testing"]);

const problemKinds = { loose: "loose", moduleCase: "moduleCase", stray: "stray", strayDir: "strayDir" } as const;

type Problem =
  | { messageId: typeof problemKinds.loose; data: { folder: string; name: string; file: string } }
  | { messageId: typeof problemKinds.moduleCase; data: { folder: string; module: string; suggested: string } }
  | { messageId: typeof problemKinds.stray; data: { module: string; file: string } }
  | {
      messageId: typeof problemKinds.strayDir;
      data: { module: string; dir: string; file: string };
    };

const lowerFirst = (name: string): string => `${name.charAt(ZERO).toLowerCase()}${name.slice(ONE)}`;

const stemOf = (file: string): string => MODULE_FILE.exec(file)?.[ONE] ?? file;

// What is wrong with where a file sits relative to one `hooks/` or `components/` directory;
// `rest` is the path below it. null when the layout is satisfied.
const problemBelow = ({ folder, rest }: { folder: string; rest: string[] }): Nullable<Problem> => {
  const file = rest.at(MINUS_ONE) ?? "";
  const name = stemOf(file);

  if (rest.length === ONE) {
    if (name === "index" || file.endsWith(".d.ts")) {
      return null;
    }

    return { data: { file, folder, name: lowerFirst(name) }, messageId: problemKinds.loose };
  }
  const [module = "", entry = ""] = rest;

  if (module !== lowerFirst(module)) {
    return { data: { folder, module, suggested: lowerFirst(module) }, messageId: problemKinds.moduleCase };
  }

  if (rest.length === TWO) {
    const isOwnFile = name.toLowerCase() === module.toLowerCase() || name === "index" || file.endsWith(".d.ts");

    return isOwnFile ? null : { data: { file, module }, messageId: problemKinds.stray };
  }

  return MODULE_SUBDIRS.has(entry) ? null : { data: { dir: entry, file, module }, messageId: problemKinds.strayDir };
};

// The first problem with a file's place under src/; null when the file is where the layout puts it.
const placementProblem = (filename: string): Nullable<Problem> => {
  if (!SOURCE_ROOT.test(filename) || isGeneratedOrVendor(filename)) {
    return null;
  }
  const parts = filename.split("/");
  const below = parts.slice(parts.lastIndexOf("src") + ONE);

  return (
    below
      .map((part, index) => ({ part, rest: below.slice(index + ONE) }))
      .flatMap(({ part, rest }) =>
        MODULE_DIRS.has(part) && rest.length > ZERO ? [problemBelow({ folder: part, rest })] : []
      )
      .find((problem) => problem !== null) ?? null
  );
};

export const requireModuleFolder = defineRule({
  create(context) {
    const problem = placementProblem(context.filename);

    if (!problem) {
      return {};
    }

    return {
      Program(node) {
        context.report({ node, ...problem });
      }
    };
  },
  meta: {
    docs: {
      description:
        "Each hook and component lives in its own folder (`hooks/useFoo/useFoo.ts`), not loose in `hooks/` or `components/`."
    },
    messages: {
      loose:
        "`{{file}}` sits loose in `{{folder}}/`. Give it a folder of its own: `{{folder}}/{{name}}/{{file}}`, with its test beside it.",
      moduleCase:
        "`{{folder}}/{{module}}/` starts with a capital. The folder is camelCase and only its file is capitalized: `{{folder}}/{{suggested}}/`.",
      stray:
        "`{{file}}` sits beside `{{module}}`. A helper of `{{module}}` is a util of its own: `{{module}}/utils/<name>/<name>.ts`.",
      strayDir:
        "`{{dir}}/` is not a place for `{{file}}` under `{{module}}`. Only `utils/`, `hooks/`, `components/`, `constants/`, `types/`, `schemas/` and `testing/` nest inside a module."
    },
    schema: [],
    type: "suggestion"
  }
});
