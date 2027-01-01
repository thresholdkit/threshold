// A file that holds a secret, on a real file system: it replaces nothing, only its user may read it, and a failed write
// leaves nothing behind.
import {
  chmod,
  type link,
  mkdir,
  mkdtemp,
  type open,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  type unlink,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it as base, vi } from "vite-plus/test";

import { writeSecretFile } from "./secretFile";

const OWNER_ONLY = 0o600;
const MODE_BITS = 0o777;
const READ_ONLY = 0o500;
const OWNER_DIRECTORY = 0o700;
const LONG_CONTENT_LENGTH = 1_000_000;
const ROOT_USER = 0;
// It has no modes, and refuses to sync a directory.
const isWindows = process.platform === "win32";

// Which calls fail, for the failures that no real file system gives on demand. Without one, every call is the real one.
const failing = vi.hoisted(() => ({
  link: false,
  syncOfDirectory: false,
  syncOfFile: false,
  unlinkOfTemporary: false
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<{ link: typeof link; open: typeof open; unlink: typeof unlink }>();
  const failure = (code: string) => Object.assign(new Error(code), { code });

  return {
    ...actual,
    link: async (from: string, to: string) => {
      if (failing.link) {
        throw failure("EPERM");
      }

      return actual.link(from, to);
    },
    open: async (path: string, flags?: string, mode?: number) => {
      const handle = await actual.open(path, flags, mode);
      const isFailing = flags === undefined ? failing.syncOfDirectory : failing.syncOfFile;

      if (isFailing) {
        handle.sync = async () => {
          throw failure("EIO");
        };
      }

      return handle;
    },
    unlink: async (path: string) => {
      if (failing.unlinkOfTemporary && path.endsWith(".tmp")) {
        throw failure("EBUSY");
      }

      return actual.unlink(path);
    }
  };
});

const it = base.extend<{ directory: string; path: string }>({
  // oxlint-disable-next-line no-empty-pattern
  directory: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "secret-"));

    try {
      await use(directory);
    } finally {
      Object.assign(failing, { link: false, syncOfDirectory: false, syncOfFile: false, unlinkOfTemporary: false });
      await chmod(directory, OWNER_DIRECTORY);
      await rm(directory, { force: true, recursive: true });
    }
  },
  path: async ({ directory }, use) => use(join(directory, "root.key"))
});

const write = async ({ content = "new", path }: { content?: string; path: string }) =>
  writeSecretFile({ content, path });

describe("a path that is taken", () => {
  it("by a file is refused, and the file stays as it was", async ({ directory, path }) => {
    await writeFile(path, "kept");

    expect(await write({ path })).toMatchObject({ code: "key_file_in_the_way", ok: false });
    expect(await readFile(path, "utf8")).toBe("kept");
    expect(await readdir(directory)).toStrictEqual(["root.key"]);
  });

  it("by a directory is refused", async ({ directory, path }) => {
    await mkdir(path);

    expect(await write({ path })).toMatchObject({ code: "key_file_in_the_way", ok: false });
    expect(await readdir(path)).toStrictEqual([]);
    expect(await readdir(directory)).toStrictEqual(["root.key"]);
  });

  it("by a link to a file is refused, and neither the link nor the file changes", async ({ directory, path }) => {
    const target = join(directory, "target");
    await writeFile(target, "kept");
    await symlink(target, path);

    expect(await write({ path })).toMatchObject({ code: "key_file_in_the_way", ok: false });
    expect(await readlink(path)).toBe(target);
    expect(await readFile(target, "utf8")).toBe("kept");
    expect(await readdir(directory)).toStrictEqual(["root.key", "target"]);
  });

  it("by a link that leads nowhere is refused, and nothing is made where it leads", async ({ directory, path }) => {
    const target = join(directory, "target");
    await symlink(target, path);

    expect(await write({ path })).toMatchObject({ code: "key_file_in_the_way", ok: false });
    expect(await readlink(path)).toBe(target);
    expect(await readdir(directory)).toStrictEqual(["root.key"]);
  });
});

describe("a written file", () => {
  it.skipIf(isWindows)("is readable by its user only, also where the process would allow more", async ({ path }) => {
    const previous = process.umask(0);

    try {
      await write({ path });
    } finally {
      process.umask(previous);
    }

    const { mode } = await stat(path);
    expect(mode & MODE_BITS).toBe(OWNER_ONLY);
  });

  it("holds the whole content of one of two writers, and the other is refused", async ({ directory, path }) => {
    const contents = ["a".repeat(LONG_CONTENT_LENGTH), "b".repeat(LONG_CONTENT_LENGTH)];

    const results = await Promise.all(contents.map(async (content) => write({ content, path })));

    const winner = results.findIndex(({ ok }) => ok);
    const written = results.filter(({ ok }) => ok);
    expect(written).toHaveLength(1);
    expect(await readFile(path, "utf8")).toBe(contents[winner]);
    expect(await readdir(directory)).toStrictEqual(["root.key"]);
  });
});

describe("a write on Windows", () => {
  const { platform } = process;

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  it("does not sync the directory, which Windows refuses", async ({ directory, path }) => {
    Object.defineProperty(process, "platform", { value: "win32" });
    failing.syncOfDirectory = true;

    await write({ content: "secret", path });

    expect(await readFile(path, "utf8")).toBe("secret");
    expect(await readdir(directory)).toStrictEqual(["root.key"]);
  });
});

describe("a write that fails", () => {
  it("makes nothing when the directory is missing", async ({ directory }) => {
    const path = join(directory, "missing", "root.key");

    expect(await write({ path })).toMatchObject({ cause: { code: "ENOENT" }, code: "key_not_written", ok: false });
    expect(await readdir(directory)).toStrictEqual([]);
  });

  // The superuser may write a directory that denies it.
  it.skipIf(isWindows || process.getuid?.() === ROOT_USER)(
    "makes nothing in a directory without write permission",
    async ({ directory, path }) => {
      await chmod(directory, READ_ONLY);

      expect(await write({ path })).toMatchObject({ cause: { code: "EACCES" }, code: "key_not_written", ok: false });
      expect(await readdir(directory)).toStrictEqual([]);
    }
  );

  it.for([
    { code: "EIO", failure: "syncOfFile" as const, what: "the content cannot be saved" },
    { code: "EPERM", failure: "link" as const, what: "the path cannot be linked" },
    { code: "EBUSY", failure: "unlinkOfTemporary" as const, what: "the temporary file cannot be removed" }
  ])("leaves no file at the path when $what", async ({ code, failure }, { directory, path }) => {
    failing[failure] = true;

    expect(await write({ path })).toMatchObject({ cause: { code }, code: "key_not_written", ok: false });
    const files = await readdir(directory);
    expect(files.filter((file) => !file.endsWith(".tmp"))).toStrictEqual([]);
  });

  it.skipIf(isWindows)("leaves no file when the directory cannot be saved", async ({ directory, path }) => {
    failing.syncOfDirectory = true;

    expect(await write({ path })).toMatchObject({ cause: { code: "EIO" }, code: "key_not_written", ok: false });
    expect(await readdir(directory)).toStrictEqual([]);
  });

  it("leaves no temporary file when the content cannot be saved", async ({ directory, path }) => {
    failing.syncOfFile = true;

    expect(await write({ path })).toMatchObject({ cause: { code: "EIO" }, code: "key_not_written", ok: false });
    expect(await readdir(directory)).toStrictEqual([]);
  });

  it("reports what failed first when the clean-up fails too", async ({ path }) => {
    failing.syncOfFile = true;
    failing.unlinkOfTemporary = true;

    expect(await write({ path })).toMatchObject({ cause: { code: "EIO" }, code: "key_not_written", ok: false });
  });

  it("keeps a file that another made when its own link is refused", async ({ path }) => {
    await writeFile(path, "kept");
    failing.unlinkOfTemporary = true;

    expect(await write({ path })).toMatchObject({ code: "key_file_in_the_way", ok: false });
    expect(await readFile(path, "utf8")).toBe("kept");
  });
});
