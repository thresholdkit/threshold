// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createScopeKinds } from "./createScopeKinds";

// @ts-expect-error the instance is always there
createScopeKinds(["instance", "board"]);
// @ts-expect-error "all" lists the kinds
createScopeKinds(["all"]);
// @ts-expect-error one name twice
createScopeKinds(["board", "board"]);
const widened: string[] = ["all"];
// @ts-expect-error names that the types cannot read
createScopeKinds(widened);
// @ts-expect-error a kind that was not named
export const unknown = createScopeKinds(["board"]).page;
