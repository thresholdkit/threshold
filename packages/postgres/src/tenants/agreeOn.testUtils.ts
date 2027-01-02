import type { ApplyCommand } from "@thresholdkit/engine";

import { assert } from "vite-plus/test";

type Request = ApplyCommand["request"];

// For the requests that no agreement is compared for: those refused before it.
const AGREEMENT_LENGTH = 64;
export const NO_AGREEMENT = "0".repeat(AGREEMENT_LENGTH);

// Does the dry run that an execution starts with. `agreed` is the request to execute, and null where the dry run did
// not agree to it: `checked` then says why.
export const agreeOn = async <Message extends { agreement?: string; type: string }>({
  request: { expectedHeadVersion, files },
  run
}: {
  request: Extract<Request, { dryRun: false }>;
  run: (request: Request) => AsyncIterable<Message>;
}) => {
  const [{ agreement: _given, ...file }] = files;
  const checked: Message[] = [];

  for await (const message of run({ dryRun: true, expectedHeadVersion, files: [file] })) {
    checked.push(message);
  }

  const done = checked.find(({ type }) => type === "done");

  if (done === undefined) {
    return { agreed: null, checked };
  }

  assert(done.agreement);

  return {
    agreed: { dryRun: false, expectedHeadVersion, files: [{ ...file, agreement: done.agreement }] } satisfies Request,
    checked
  };
};
