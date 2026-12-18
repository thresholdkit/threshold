import { applyMessageSchema } from "@thresholdkit/migration-protocol";
import { describe, expect, it } from "vite-plus/test";

import { applyErrorDetails, toErrorMessage } from "./applyErrors";

describe("toErrorMessage", () => {
  it("builds an error line that matches the protocol", () => {
    const message = toErrorMessage({ code: "inProgress", detail: applyErrorDetails.busy });

    expect(applyMessageSchema.parse(message)).toStrictEqual({
      code: "inProgress",
      detail: "Another migration is running",
      type: "error"
    });
  });
});
