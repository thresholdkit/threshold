import { describe, expect } from "vite-plus/test";

import { loadMigration } from "./loadMigration";
import { itWithProject, type Project } from "./project.testUtils";
import { readMigrationFiles } from "./readMigrationFiles";

const FOLDER = "migrations";
const FIRST = "1795600000000_initial";
const SECOND = "1795700000000_rename";

const createSso = { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } };

// What `defineMigration(...)` returns, written by hand: a project in a temporary folder cannot import the package.
const migrationOf = (ops: unknown) => `export default { build: () => (${JSON.stringify(ops)}) };\n`;

describe("readMigrationFiles", () => {
  itWithProject("lists the files in name order, and runs none", async ({ project }) => {
    await project.write({ content: "throw new Error('run');\n", file: `${FOLDER}/${SECOND}.ts` });
    await project.write({ content: "throw new Error('run');\n", file: `${FOLDER}/${FIRST}.ts` });
    await project.write({ content: "notes", file: `${FOLDER}/README.md` });

    expect(await readMigrationFiles(project.path(FOLDER))).toMatchObject({
      migrations: [{ name: FIRST }, { name: SECOND }],
      ok: true
    });
  });

  itWithProject("has no migrations without a folder", async ({ project }) => {
    expect(await readMigrationFiles(project.path(FOLDER))).toStrictEqual({ migrations: [], ok: true });
  });

  itWithProject(
    "gives a file one checksum with either line ending, and another after a change",
    async ({ project }) => {
      const checksumWith = async (content: string) => {
        await project.write({ content, file: `${FOLDER}/${FIRST}.ts` });
        const read = await readMigrationFiles(project.path(FOLDER));

        return read.ok ? read.migrations[0]?.checksum : null;
      };
      const unix = await checksumWith("one\ntwo\n");

      expect(unix).toMatch(/^[\da-f]{64}$/);
      expect(await checksumWith("one\r\ntwo\r\n")).toBe(unix);
      expect(await checksumWith("one\ntwo \n")).not.toBe(unix);
    }
  );

  itWithProject("refuses files that are not named as a migration", async ({ project }) => {
    await project.write({ content: "", file: `${FOLDER}/${FIRST}.ts` });
    await project.write({ content: "", file: `${FOLDER}/helpers.ts` });
    await project.write({ content: "", file: `${FOLDER}/add_sso.ts` });

    expect(await readMigrationFiles(project.path(FOLDER))).toMatchObject({
      failure: {
        code: "invalid_name",
        message: "Not named as a migration, {timestamp}_{name}.ts: add_sso.ts, helpers.ts."
      },
      ok: false
    });
  });

  itWithProject("says when the folder is a file", async ({ project }) => {
    await project.write({ content: "", file: FOLDER });

    expect(await readMigrationFiles(project.path(FOLDER))).toMatchObject({
      failure: { code: "read_failed", message: "The migrations could not be read (ENOTDIR)." },
      ok: false
    });
  });
});

describe("loadMigration", () => {
  const load = async ({ content, project }: { content: string; project: Project }) => {
    await project.write({ content, file: `${FOLDER}/${FIRST}.ts` });
    const read = await readMigrationFiles(project.path(FOLDER));
    const [file] = read.ok ? read.migrations : [];

    return file && loadMigration(file);
  };

  itWithProject("returns the operations of the file", async ({ project }) => {
    expect(await load({ content: migrationOf([createSso]), project })).toStrictEqual({ ok: true, ops: [createSso] });
  });

  itWithProject("reads a file again after a change", async ({ project }) => {
    await load({ content: migrationOf([createSso]), project });

    expect(await load({ content: migrationOf([]), project })).toStrictEqual({ ok: true, ops: [] });
  });

  itWithProject.for([
    {
      content: "export const first = 1;\n",
      name: "no default export",
      reason: "it does not export one: write `export default defineMigration(...)`."
    },
    { content: 'throw new Error("no such thing");\n', name: "a file that throws", reason: "no such thing" },
    {
      content: 'export default { build: () => { throw new Error("no such step"); } };\n',
      name: "a step that throws",
      reason: "no such step"
    },
    {
      content: "export default { build: () => undefined };\n",
      name: "no steps",
      reason: "it does not return its steps"
    },
    {
      content: migrationOf([createSso, { ...createSso, spec: { type: "text" } }]),
      name: "a step of plain JavaScript that the types refuse",
      reason: "step 2 is not valid at spec.type"
    }
  ])("refuses $name", async ({ content, reason }, { project }) => {
    expect(await load({ content, project })).toMatchObject({
      failure: {
        code: "invalid_migration",
        message: expect.stringContaining(`The migration ${FIRST} could not be loaded: ${reason}`)
      },
      ok: false
    });
  });
});
