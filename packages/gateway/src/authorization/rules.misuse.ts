// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { type ScopeAccess, isAllowed } from "./rules";

declare const access: ScopeAccess;

// @ts-expect-error an open policy is answered by the authorizer, which knows the caller's relation to the target
isAllowed({ access, policy: { list: true } });
