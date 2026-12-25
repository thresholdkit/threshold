import { expectTypeOf } from "vite-plus/test";

import type { ScopeRef } from "./defineStructure";

// Every kind but the instance has an id.
expectTypeOf<ScopeRef<"instance" | "workspace">>().toEqualTypeOf<
  { kind: "instance" } | { id: string; kind: "workspace" }
>();
expectTypeOf<ScopeRef<"instance" | "workspace">>().toExtend<ScopeRef>();
