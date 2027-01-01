import { nook, ok } from "@thresholdkit/utilities";
import { readFile } from "node:fs/promises";

import { defineSecretStorage } from "./defineSecretStorage";

// An editor or a mounted secret ends the file with a newline, which is not part of the secret.
const FINAL_NEWLINE = /\r?\n$/;

// The setting holds the secret itself. A value that was read cannot change, so it is never read again.
export const valueStorage = defineSecretStorage({
  isStatic: true,
  name: "value",
  read: async (value: string) => ok({ value })
});

export const fileStorage = defineSecretStorage({
  isStatic: false,
  name: "file",
  read: async (path: string) => {
    // The message of the error names the path and never the content of the file.
    const content = await readFile(path, "utf8").catch((error: Error) => nook({ message: error.message }));

    if (typeof content !== "string") {
      return content;
    }

    const value = content.replace(FINAL_NEWLINE, "");

    return value === "" ? nook({ message: `${path} is empty` }) : ok({ value });
  }
});
