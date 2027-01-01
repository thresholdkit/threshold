import { errorCode } from "@thresholdkit/settings";
import { nook, ok } from "@thresholdkit/utilities";
import { randomUUID } from "node:crypto";
import { link, lstat, open, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import { bootRefusals } from "./bootRefusals";

const OWNER_ONLY = 0o600;
const FILE_EXISTS = "EEXIST";

// Anything at the path counts, also a directory or a link that leads nowhere.
export const isTaken = async (path: string) => {
  try {
    await lstat(path);

    return true;
  } catch {
    return false;
  }
};

const syncDirectory = async (path: string) => {
  // Windows has no such call: it refuses to sync a directory.
  if (process.platform === "win32") {
    return;
  }

  const directory = await open(path);

  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
};

const linkNewFile = async ({ content, path }: { content: string; path: string }) => {
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  const file = await open(temporary, "wx", OWNER_ONLY);
  // Only a file that this call linked may be taken away again.
  let isLinked = false;

  try {
    await file.writeFile(content);
    await file.sync();
    await file.close();
    await link(temporary, path);
    isLinked = true;
    await unlink(temporary);
    await syncDirectory(dirname(path));
  } catch (error) {
    // A clean-up that fails too must not take the place of the first error.
    await Promise.allSettled([file.close(), unlink(temporary), ...(isLinked ? [unlink(path)] : [])]);
    throw error;
  }
};

// Never replaces a file. The content is written to a `.tmp` file beside `path` and then linked to it, which fails when the
// path is taken, so nobody reads a part of it. On disk before it succeeds, the directory entry too. When it fails it
// takes its files away again; one that cannot be removed stays, with the content in it.
export const writeSecretFile = async ({ content, path }: { content: string; path: string }) => {
  try {
    await linkNewFile({ content, path });

    return ok();
  } catch (error) {
    return errorCode(error) === FILE_EXISTS
      ? nook({ cause: error, code: bootRefusals.keyFileInTheWay })
      : nook({ cause: error, code: bootRefusals.keyNotWritten });
  }
};
