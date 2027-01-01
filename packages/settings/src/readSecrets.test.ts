import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, describe, expect, it as base, vi } from "vite-plus/test";

import { type SecretLocation, defineSecretLocation } from "./defineSecretLocation";
import { defineSecretStorage } from "./defineSecretStorage";
import { type SecretFailure, readSecrets } from "./readSecrets";
import { environmentStorage, fileStorage } from "./secretStorages";
import { settingNames } from "./settingNames";

const key = settingNames.databasePassword;

const fromFile = (path: string) =>
  defineSecretLocation({ place: path, setting: settingNames.databasePasswordFile, storage: fileStorage });

// A store that a test fills: a place is a name in it, and a missing name rejects like a failed read.
const createStore = (entries: Map<string, string>) =>
  defineSecretStorage({
    isStatic: false,
    name: "custom",
    read: async (name: string) => {
      const value = entries.get(name);

      if (value === undefined) {
        throw new Error(`${name} is not in the store`);
      }

      return { value };
    }
  });

const it = base.extend<{
  open: (location?: SecretLocation) => Promise<{
    failures: SecretFailure[];
    secrets: Extract<Awaited<ReturnType<typeof readSecrets>>, { ok: true }>["secrets"];
  }>;
  path: string;
}>({
  open: async ({ path }, use) => {
    await use(async (location = fromFile(path)) => {
      const failures: SecretFailure[] = [];
      const result = await readSecrets<string>({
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

describe("readSecrets", () => {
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

    const result = await readSecrets({
      locations: { [key]: fromFile(path) },
      onReadError: () => undefined
    });

    assert(!result.ok);
    expect(result.missing).toMatchObject([
      { error: { message: expect.stringContaining(path) }, key, setting: "DATABASE_PASSWORD_FILE" }
    ]);
  });

  it("keeps the last value for a caller whose listener rejects", async ({ path }) => {
    const result = await readSecrets({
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
    const { secrets } = await open(
      defineSecretLocation({ place: "from-env", setting: key, storage: environmentStorage })
    );

    await unlink(path);

    expect(await secrets.get(key)).toBe("from-env");
  });

  it("reads a static value once, however often it is asked", async () => {
    const readValue = vi.fn(async (value: string) => ({ value }));
    const fixed = defineSecretStorage({ isStatic: true, name: "fixed", read: readValue });
    const result = await readSecrets({
      locations: { [key]: defineSecretLocation({ place: "fixed-value", setting: key, storage: fixed }) },
      onReadError: () => undefined
    });

    assert(result.ok);
    await result.secrets.get(key);
    await result.secrets.get(key);

    expect(await result.secrets.get(key)).toBe("fixed-value");
    expect(readValue).toHaveBeenCalledTimes(1);
  });

  it("throws for a key that no location names", async ({ open }) => {
    const { secrets } = await open();

    await expect(secrets.get(settingNames.seedKeyHash)).rejects.toThrow("no secret is named SEED_KEY_HASH");
  });
});

describe("a storage declared with defineSecretStorage", () => {
  it("reads its place again on each get, and uses the new value", async () => {
    const entries = new Map([["database", "first"]]);
    const result = await readSecrets({
      locations: {
        [key]: defineSecretLocation({ place: "database", setting: key, storage: createStore(entries) })
      },
      onReadError: () => undefined
    });

    assert(result.ok);
    entries.set("database", "second");

    expect(await result.secrets.get(key)).toBe("second");
  });

  it("keeps the last value and reports a later read that rejects, until it reads again", async () => {
    const entries = new Map([["database", "first"]]);
    const failures: SecretFailure[] = [];
    const result = await readSecrets({
      locations: {
        [key]: defineSecretLocation({ place: "database", setting: key, storage: createStore(entries) })
      },
      onReadError: (failure) => failures.push(failure)
    });

    assert(result.ok);
    entries.delete("database");

    expect(await result.secrets.get(key)).toBe("first");
    expect(failures).toMatchObject([
      { error: { message: "database is not in the store" }, key, setting: "DATABASE_PASSWORD" }
    ]);

    entries.set("database", "third");

    expect(await result.secrets.get(key)).toBe("third");
  });

  it("names every location whose first read fails", async () => {
    const empty = createStore(new Map());
    const result = await readSecrets({
      locations: {
        [key]: defineSecretLocation({ place: "database", setting: key, storage: empty }),
        [settingNames.databaseMaintenancePassword]: defineSecretLocation({
          place: "maintenance",
          setting: settingNames.databaseMaintenancePassword,
          storage: empty
        })
      },
      onReadError: () => undefined
    });

    assert(!result.ok);
    expect(result.missing).toMatchObject([
      { error: { message: "database is not in the store" }, key, setting: "DATABASE_PASSWORD" },
      {
        error: { message: "maintenance is not in the store" },
        key: "DATABASE_MAINTENANCE_PASSWORD",
        setting: "DATABASE_MAINTENANCE_PASSWORD"
      }
    ]);
  });

  it("names only the location whose first read fails", async () => {
    const store = createStore(new Map([["database", "first"]]));
    const result = await readSecrets({
      locations: {
        [key]: defineSecretLocation({ place: "database", setting: key, storage: store }),
        [settingNames.databaseMaintenancePassword]: defineSecretLocation({
          place: "maintenance",
          setting: settingNames.databaseMaintenancePassword,
          storage: store
        })
      },
      onReadError: () => undefined
    });

    assert(!result.ok);
    expect(result.missing).toMatchObject([
      {
        error: { message: "maintenance is not in the store" },
        key: "DATABASE_MAINTENANCE_PASSWORD",
        setting: "DATABASE_MAINTENANCE_PASSWORD"
      }
    ]);
  });

  it("reports a first read that rejects as missing, with its key and setting", async () => {
    const store = createStore(new Map());
    const result = await readSecrets({
      locations: {
        [key]: defineSecretLocation({ place: "database", setting: key, storage: store })
      },
      onReadError: () => undefined
    });

    assert(!result.ok);
    expect(result.missing).toMatchObject([
      { error: { message: "database is not in the store" }, key, setting: "DATABASE_PASSWORD" }
    ]);
  });
});
