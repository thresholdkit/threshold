import { nook, ok } from "@thresholdkit/utilities";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { describeFileFault } from "./fileFault";

// Creates a file, and fails where there is one already. Nothing is removed after a failure, as the file at this path
// may not be from this call.
export const createFile = async ({ content, file }: { content: string; file: string }) => {
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content, { flag: "wx" });
  } catch (error) {
    return nook({ reason: describeFileFault(error) });
  }

  return ok();
};
