import { createCommands, nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AdmissionCheck, Notice, Module } from "../composition/defineModule";

import { actionClasses } from "../composition/actionClasses";
import { checkAdmission } from "./admission";

const pageCommands = createCommands("pages", ["list"]);
const first = { code: "first", severity: "info" } satisfies Notice;
const second = { code: "second", severity: "warning" } satisfies Notice;
const call = {
  action: pageCommands.list,
  actionClass: actionClasses.read,
  chain: [{ kind: "instance" }],
  now: new Date("2026-01-01T00:00:00Z")
} as const;

const moduleWith = ({ admission, name }: { admission?: AdmissionCheck; name: string }) =>
  ({ admission, name, scopeKinds: ["instance"] }) satisfies Module;
const admitting = (notice: Notice) => vi.fn<AdmissionCheck>(async () => ok({ notices: [notice] }));

describe("checkAdmission", () => {
  it("notices merged from passing checks", async () => {
    const one = admitting(first);
    const two = admitting(second);
    const modules = [
      moduleWith({ admission: one, name: "one" }),
      moduleWith({ name: "none" }),
      moduleWith({ admission: two, name: "two" })
    ];

    expect(await checkAdmission({ ...call, modules })).toStrictEqual({ notices: [first, second], ok: true });
    expect(one).toHaveBeenCalledExactlyOnceWith(call);
    expect(two).toHaveBeenCalledExactlyOnceWith(call);
  });

  it("stops at the first refusal, with its reason and the notices so far", async () => {
    const after = admitting(first);
    const modules = [
      moduleWith({ admission: admitting(first), name: "one" }),
      moduleWith({ admission: async () => nook({ notices: [second], reason: "suspended" }), name: "two" }),
      moduleWith({ admission: after, name: "three" })
    ];

    expect(await checkAdmission({ ...call, modules })).toStrictEqual({
      notices: [first, second],
      ok: false,
      reason: "suspended"
    });
    expect(after).not.toHaveBeenCalled();
  });
});
