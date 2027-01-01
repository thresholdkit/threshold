import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import { runBootChecks } from "./runBootChecks";

const now = new Date("2030-01-01T00:00:00Z");
const warning = (text: string) => async () => ok({ warnings: [text] });
const refusing = async () => nook({ code: "smoke_detected" });

describe("the boot checks of the modules", () => {
  it("run one after the other in module order", async () => {
    const events: string[] = [];
    const slow = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      events.push("first done");

      return ok({ warnings: [] });
    };
    const next = async () => {
      events.push("second asked");

      return ok({ warnings: [] });
    };

    await runBootChecks({
      modules: [
        { bootCheck: slow, name: "first" },
        { bootCheck: next, name: "second" }
      ],
      now
    });

    expect(events).toStrictEqual(["first done", "second asked"]);
  });

  it("stop at the first refusal", async () => {
    const later = vi.fn(warning("not reached"));

    const checked = await runBootChecks({
      modules: [
        { bootCheck: refusing, name: "alarm" },
        { bootCheck: later, name: "later" }
      ],
      now
    });

    expect(checked).toMatchObject({ code: "smoke_detected", module: "alarm", ok: false });
    expect(later).not.toHaveBeenCalled();
  });

  it("keep the warnings of the modules before a refusal", async () => {
    const checked = await runBootChecks({
      modules: [
        { bootCheck: warning("the battery is low"), name: "battery" },
        { name: "quiet" },
        { bootCheck: refusing, name: "alarm" }
      ],
      now
    });

    expect(checked.warnings).toStrictEqual([{ module: "battery", warning: "the battery is low" }]);
  });
});
