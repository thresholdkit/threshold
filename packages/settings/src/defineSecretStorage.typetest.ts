// Every case here must compile: the storage keeps its literal name and static flag, and its place has the type of `read`.
import { ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import { defineSecretStorage } from "./defineSecretStorage";

const custom = defineSecretStorage({
  isStatic: true,
  name: "custom",
  read: async (place: string) => ok({ value: place })
});

expectTypeOf(custom.name).toEqualTypeOf<"custom">();
expectTypeOf(custom.isStatic).toEqualTypeOf<true>();
expectTypeOf(custom.read).parameter(0).toEqualTypeOf<string>();
