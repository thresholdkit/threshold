import type { AccessActions } from "../access/accessActions";

import { defineOutlet } from "./defineOutlet";

// Each name is written out, so that one without its action does not compile.
export const outlet = ({ bindings, keys, ownership, roles }: AccessActions) =>
  defineOutlet({
    bindings: { grant: bindings.grant, list: bindings.list, revoke: bindings.revoke },
    keys: { create: keys.create, list: keys.list, revoke: keys.revoke },
    ownership: { transfer: ownership.transfer },
    roles: { create: roles.create, delete: roles.delete, list: roles.list }
  });
