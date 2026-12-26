import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, expect, it as base } from "vite-plus/test";

import { type SecretFailure, createSecrets } from "./createSecrets";
import { type SecretLocation, secretOrigins } from "./secretLocation";
import { settingNames } from "./settingNames";

const key = settingNames.databasePassword;

const fromFile = (path: string) =>
  ({ from: secretOrigins.file, path, setting: settingNames.databasePasswordFile }) satisfies SecretLocation;

const it = base.extend<{
  open: (location?: SecretLocation) => Promise<{
    failures: SecretFailure[];
    secrets: Extract<Awaited<ReturnType<typeof createSecrets>>, { ok: true }>["secrets"];
  }>;
  path: string;
}>({
  open: async ({ path }, use) => {
    await use(async (location = fromFile(path)) => {
      const failures: SecretFailure[] = [];
      const result = await createSecrets<string>({
        locations: { [key]: location },
        onReadError: (failure) => failures.push(failure)
      });

      if (!result.ok) {
        throw new Error("a secret is missing");
      }

      return { failures, secrets: result.secrets };
    });
  },
  path: async ({ task }, use) => {
    const directory = await mkdtemp(join(tmpdir(), `secret-${task.id}-`));
    const path = join(directory, "password");

    await writeFile(path, "first\n");
    await use(path);
    await rm(directory, { force: true, recursive: true });
  }
});

describe("createSecrets", () => {
  it.for([
    { content: "first", expected: "first" },
    { content: "first\n", expected: "first" },
    { content: "first\r\n", expected: "first" },
    { content: " spaced \n\n", expected: " spaced \n" }
  ])("drops one final newline of $content", async ({ content, expected }, { open, path }) => {
    await writeFile(path, content);
    const { secrets } = await open();

    expect(await secrets.get(key)).toBe(expected);
  });

  it.for([
    { content: "", name: "an empty file" },
    { content: "\n", name: "a file that holds a newline only" },
    { content: null, name: "no file" }
  ])("stops the start on $name, naming the key and the setting", async ({ content }, { path }) => {
    await (content === null ? unlink(path) : writeFile(path, content));

    const result = await createSecrets({
      locations: { [key]: fromFile(path) },
      onReadError: () => undefined
    });

    expect(result).toMatchObject({ missing: [{ key, setting: "DATABASE_PASSWORD_FILE" }], ok: false });
    expect(!result.ok && result.missing[0]?.error.message).toContain(path);
  });

  it("keeps the last value for a caller whose listener rejects", async ({ path }) => {
    const result = await createSecrets({
      locations: { [key]: fromFile(path) },
      onReadError: async () => Promise.reject(new Error("the listener failed"))
    });
    await unlink(path);

    assert(result.ok);
    expect(await result.secrets.get(key)).toBe("first");
  });

  it("reads the file again on each get", async ({ open, path }) => {
    const { secrets } = await open();

    await writeFile(path, "second\n");

    expect(await secrets.get(key)).toBe("second");
  });

  it.for([
    { content: "", name: "an emptied file" },
    { content: null, name: "a removed file" }
  ])("keeps the last value and reports $name, until it can be read again", async ({ content }, { open, path }) => {
    const { failures, secrets } = await open();
    await writeFile(path, "second");
    await secrets.get(key);
    await (content === null ? unlink(path) : writeFile(path, content));

    expect(await secrets.get(key)).toBe("second");
    expect(failures).toMatchObject([{ key, setting: "DATABASE_PASSWORD_FILE" }]);
    expect(failures[0]?.error.message).not.toContain("second");

    await writeFile(path, "third");

    expect(await secrets.get(key)).toBe("third");
  });

  it("gives a value from the environment without reading a file", async ({ open, path }) => {
    const { secrets } = await open({ from: secretOrigins.environment, setting: key, value: "from-env" });

    await unlink(path);

    expect(await secrets.get(key)).toBe("from-env");
  });
});
