import { describe, expect, it } from "vite-plus/test";

import { hashValue } from "./hashValue";

// Each literal hash is `sha256sum` of the canonical text, written out by hand beside it.
// {"definition":"grant","key":"sso","op":"create","spec":{"type":"boolean"}}
const SSO_HASH = "706192c0cfb6e3d2700bbe3a5941257959bdb0fd109d2342f8e2f7acfb6968d4";
// {"definition":"grant","description":"","key":"sso","op":"create","spec":{"type":"boolean"}}
const EMPTY_DESCRIPTION_HASH = "c470f69451209c9dad6260168ad05798bb021a546e14cfaa1c04c82b48e29a92";
// {"definition":"grant","key":"tier","op":"create","spec":{"options":["a","b"],"type":"enum"}}
const A_THEN_B_HASH = "f4bfa72de8596ec7c9f986d6bbe3ee381fc414a9132b9e89878cd074a42d959c";
// {"definition":"grant","key":"tier","op":"create","spec":{"options":["b","a"],"type":"enum"}}
const B_THEN_A_HASH = "b8d0bd5645ddff8c717c77e3d7d9a69c60496be6818a338d8f5b6462d428279e";

const sso = { definition: "grant", key: "sso", op: "create", spec: { type: "boolean" } };
const tierOf = (options: ReadonlyArray<string>) => ({
  definition: "grant",
  key: "tier",
  op: "create",
  spec: { options, type: "enum" }
});

const withKeysReversed = (value: object) => Object.fromEntries(Object.entries(value).toReversed());

describe("hashValue", () => {
  it.each([
    { hash: SSO_HASH, value: sso, what: "an operation" },
    {
      hash: A_THEN_B_HASH,
      value: withKeysReversed({ ...tierOf(["a", "b"]), spec: withKeysReversed({ options: ["a", "b"], type: "enum" }) }),
      what: "the same operation with its keys in another order, at every depth"
    },
    { hash: SSO_HASH, value: { ...sso, description: undefined }, what: "an undefined field as an absent one" },
    { hash: EMPTY_DESCRIPTION_HASH, value: { ...sso, description: "" }, what: "an empty text as a value" },
    { hash: A_THEN_B_HASH, value: tierOf(["a", "b"]), what: "a list in its order" },
    { hash: B_THEN_A_HASH, value: tierOf(["b", "a"]), what: "a list in the other order" }
  ])("hashes $what", async ({ hash, value }) => {
    expect(await hashValue(value)).toBe(hash);
  });
});
