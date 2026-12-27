import { lstat, open, unlink } from "node:fs/promises";
import { dirname } from "node:path";

const OWNER_ONLY = 0o600;

// Anything at the path counts, also a directory or a link that leads nowhere.
export const isTaken = async (path: string) => {
  try {
    await lstat(path);

    return true;
  } catch {
    return false;
  }
};

// Never replaces a file, and leaves none behind when it fails. On disk before it returns, the directory entry too.
export const writeSecretFile = async ({ content, path }: { content: string; path: string }) => {
  const file = await open(path, "wx", OWNER_ONLY);

  try {
    await file.writeFile(content);
    await file.sync();
    const directory = await open(dirname(path));

    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    await unlink(path);
    throw error;
  } finally {
    await file.close();
  }
};
