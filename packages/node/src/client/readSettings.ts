import type { Nullable } from "@thresholdkit/utilities";

import { z } from "zod";

import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

// What a header carries as it stands: visible ASCII. `fetch` quotes a header that it refuses in its error, and that
// header would be the key.
const keySchema = z.string().regex(/^[\x21-\x2b\x2d-\x7e]+$/);
const targetSchema = z.string().regex(/^[\x21-\x7e]+$/);

const protocols = new Set(["http:", "https:"]);

// The value is never part of the message: a setting given in the wrong place can be the key.
const invalidSetting = (message: string) => new ThresholdError({ code: thresholdErrorCodes.invalidSetting, message });

const readHost = (host: string) => {
  const url = URL.parse(host);

  // A lone `?` or `#` leaves `search` and `hash` empty, so the given text is asked.
  if (url === null || !protocols.has(url.protocol) || url.username || url.password || /[?#]/.test(host)) {
    throw invalidSetting("The setting `host` is not an http or https URL without credentials, a query or a hash.");
  }

  return url.href.replace(/\/+$/, "");
};

export type Settings = { host: string; key: string; target: Nullable<string> };

export const readSettings = ({ host, key, target }: { host: string; key: string; target?: string }): Settings => {
  const baseUrl = readHost(host);

  if (!keySchema.safeParse(key).success) {
    throw invalidSetting("The setting `key` is not an API key: it is empty, or has a space, a comma or another sign.");
  }

  if (target !== undefined && !targetSchema.safeParse(target).success) {
    throw invalidSetting("The setting `target` is not a target: it is empty, or has a space or another sign.");
  }

  return { host: baseUrl, key, target: target ?? null };
};
