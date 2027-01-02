import { nook, ok } from "@thresholdkit/utilities";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

const fileFaultSchema = z.object({ code: z.string() });

// A file that holds the content already is left alone. Else the content is written beside it and moved over it, so a
// failure leaves the old file as it was.
export const writeStructureFile = async ({ content, file }: { content: string; file: string }) => {
  // A file that cannot be read is not known to hold the content. What is wrong with it shows on the write.
  const current = await readFile(file, "utf8").catch(() => null);

  if (current === content) {
    return ok({ isWritten: false });
  }

  const temporaryFile = `${file}.${randomUUID()}.tmp`;

  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(temporaryFile, content, { flag: "wx" });
    await rename(temporaryFile, file);
  } catch (error) {
    // Where the directory cannot be used, there is no temporary file to remove, and removing it fails too.
    await rm(temporaryFile, { force: true }).catch(() => undefined);
    const fault = fileFaultSchema.safeParse(error);

    return nook({ reason: fault.success ? ` (${fault.data.code})` : "" });
  }

  return ok({ isWritten: true });
};
