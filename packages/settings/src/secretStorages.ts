import { readFile } from "node:fs/promises";

import { defineSecretStorage } from "./defineSecretStorage";

// An editor or a mounted secret ends the file with a newline, which is not part of the secret.
const FINAL_NEWLINE = /\r?\n$/;

// The setting holds the secret itself. A value that was read cannot change, so it is never read again.
export const valueStorage = defineSecretStorage({
  isStatic: true,
  name: "value",
  read: async (value: string) => ({ value })
});

export const fileStorage = defineSecretStorage({
  isStatic: false,
  name: "file",
  read: async (path: string) => {
    const content = await readFile(path, "utf8");
    const value = content.replace(FINAL_NEWLINE, "");

    if (value === "") {
      throw new Error(`${path} is empty`);
    }

    return { value };
  }
});
