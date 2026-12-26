import { ok } from "@thresholdkit/utilities";

import { JSON_CONTENT_TYPE } from "./contentTypes";
import { headerNames } from "./headerNames";
import { refusedFields, tooLarge } from "./inputRefusal";

// The bytes of the body, up to the limit. It counts what arrives, since a length header can be missing or wrong.
const readBytes = async ({ limit, request }: { limit: number; request: Request }) => {
  if (Number(request.headers.get(headerNames.contentLength)) > limit) {
    return tooLarge();
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    // Leaving the loop early cancels the stream.
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;

      if (size > limit) {
        return tooLarge();
      }

      chunks.push(chunk);
    }
  } catch {
    // The body did not arrive, as when the client goes away while it sends. That is the client's doing, not an error
    // of the server.
    return refusedFields([]);
  }

  return ok({ bytes: Buffer.concat(chunks) });
};

const parseJson = (bytes: Uint8Array) => {
  try {
    return ok({ body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown });
  } catch {
    return null;
  }
};

const isJson = (contentType: string) => contentType.split(";", 1)[0]?.trim().toLowerCase() === JSON_CONTENT_TYPE;

// The body of a request as a value. A request without one has `undefined`, which the schemas then judge.
export const readBody = async ({ limit, request }: { limit: number; request: Request }) => {
  const read = await readBytes({ limit, request });

  if (!read.ok) {
    return read;
  }

  if (read.bytes.byteLength === 0) {
    return ok({ body: undefined });
  }

  const parsed = isJson(request.headers.get(headerNames.contentType) ?? "") ? parseJson(read.bytes) : null;

  return parsed ?? refusedFields([]);
};
