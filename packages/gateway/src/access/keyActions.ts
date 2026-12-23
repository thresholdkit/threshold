import { createCommands } from "@thresholdkit/engine";
import { type Nullable, nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";
import type { Subject } from "../identity/subject";
import type { OwnerReader } from "../ownership/defineOwnerStore";

import { accessPermissions } from "../authorization/permissions";
import { type ScopeAccess, checkRevoke } from "../authorization/rules";
import { type ActionContext, actionClasses, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedName } from "../composition/reservedNames";
import { createKey } from "../identity/keyFormat";
import { KEY_PREFIX } from "../identity/lockKeys";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { defineNameSchema } from "../shared/defineNameSchema";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { isSameScope, scopeIdOf } from "../structure/scopeId";
import { accessErrorCodes } from "./accessErrorCodes";
import { insertBinding } from "./bindingStore";
import { hasKey, insertKey, listKeys, readKeyBindings, revokeKey } from "./keyStore";
import { writeGrant } from "./writeGrant";

const keyCommands = createCommands(reservedName.keys, ["create", "list", "revoke"]);

// The width of the column.
const KEY_NAME_LENGTH = 100;

const createInput = z.strictObject({
  // UTC, and cut to milliseconds: Postgres rounds a finer fraction, which can reach a year of five digits that the list
  // cannot answer with. It has no year 0.
  expiresAt: z.iso
    .datetime()
    .regex(/^(?!0000)/)
    .transform((time) => new Date(time).toISOString())
    .optional(),
  name: defineNameSchema(KEY_NAME_LENGTH),
  roleId: z.guid()
});
// `key` is the plaintext. It is given here once and stored nowhere.
const createOutput = z.object({ id: z.string(), key: z.string() });
const listInput = z.strictObject({});
const listedKey = z.object({
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  id: z.string(),
  lastFour: z.string().nullable(),
  name: z.string(),
  revokedAt: z.iso.datetime().nullable()
});
const listOutput = z.object({ keys: z.array(listedKey) });
// In the database's spelling: the key is also compared as text, with the caller and with the subjects of bindings.
const revokeInput = z.strictObject({ keyId: z.guid().toLowerCase() });
const revokeOutput = z.object({});

const toIsoString = (date: Nullable<Date>) => date?.toISOString() ?? null;

// For a key that is not the caller's own, and a caller that does not own the instance. The caller must be able to take
// every binding of the key away, at the scope of each.
const checkKeyRevoke = async ({
  catalog,
  context,
  subject
}: {
  catalog: PermissionCatalog;
  context: ActionContext;
  subject: Subject;
}) => {
  const [target] = context.resolution.chain;
  const targetAccess = await context.access();

  // Before the key is read, so without the permission nothing is learned about it.
  if (!targetAccess.permissions.has(accessPermissions.keysManage)) {
    return nook({ code: accessErrorCodes.forbidden });
  }

  const bindings = await readKeyBindings({ db: context.db, subject });

  if (target.kind !== INSTANCE_KIND && !bindings.some(({ scope }) => isSameScope(scope, target))) {
    return nook({ code: accessErrorCodes.keyNotFound });
  }

  const accessByScope = new Map<string, ScopeAccess>();

  // In turn on purpose, up to the first refusal: a key can be bound at hundreds of scopes, and asking about all of them
  // at once would fill the pool's queue ahead of every other request.
  for (const { permissions, scope } of bindings) {
    const name = `${scope.kind}:${scopeIdOf(scope)}`;
    const access = accessByScope.get(name) ?? (await context.accessAt(scope));

    if (!access?.permissions.has(accessPermissions.keysManage)) {
      return nook({ code: accessErrorCodes.forbidden });
    }

    accessByScope.set(name, access);
    const checked = checkRevoke({ access, catalog, role: { permissions }, targetKind: scope.kind });

    if (!checked.ok) {
      return checked;
    }
  }

  return ok();
};

export const defineKeyActions = ({
  catalog,
  owners
}: {
  catalog: PermissionCatalog;
  owners: Readonly<Record<string, OwnerReader>>;
}) => {
  // The instance has its own store, which no module declares.
  const ownerStores = [instanceOwnerStore, ...Object.values(owners)];

  return defineActions({
    actions: {
      create: defineAction({
        class: actionClasses.management,
        input: createInput,
        output: createOutput,
        policy: { permission: accessPermissions.keysManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          // A key with a role is a grant. The new key needs no lock: nothing else can name it yet.
          const created = await writeGrant({
            context,
            receivers: [],
            roleId: input.roleId,
            write: async ({ tx }) => {
              const { keyHash, lastFour, plaintext } = createKey();
              const key = await insertKey({
                expiresAt: input.expiresAt ?? null,
                keyHash,
                lastFour,
                name: input.name,
                tx
              });

              if (!key.ok) {
                return key;
              }

              const bound = await insertBinding({
                roleId: input.roleId,
                scope: target,
                subject: `${KEY_PREFIX}${key.id}`,
                tx
              });

              return bound.ok ? ok({ id: key.id, key: plaintext }) : bound;
            }
          });

          return created.ok ? ok({ output: { id: created.id, key: created.key } }) : created;
        }
      }),
      list: defineAction({
        class: actionClasses.read,
        input: listInput,
        output: listOutput,
        policy: { permission: accessPermissions.keysManage },
        run: async ({ context }) => {
          const [target] = context.resolution.chain;
          const rows = await listKeys({ db: context.db, scope: target });
          const keys = rows.map(({ createdAt, expiresAt, revokedAt, ...key }) => ({
            ...key,
            createdAt: createdAt.toISOString(),
            expiresAt: toIsoString(expiresAt),
            revokedAt: toIsoString(revokedAt)
          }));

          return ok({ output: { keys } });
        }
      }),
      revoke: defineAction({
        class: actionClasses.security,
        input: revokeInput,
        output: revokeOutput,
        // Open, because every caller may revoke its own key. The rules for other keys are below.
        policy: { list: true },
        run: async ({ context, input }) => {
          const subject: Subject = `${KEY_PREFIX}${input.keyId}`;

          if (subject !== context.principal) {
            const visibility = await context.visibility();

            // The instance owner may revoke any key that owns no scope, also one bound where no scope resolves any more.
            if (!visibility.everything) {
              const checked = await checkKeyRevoke({ catalog, context, subject });

              if (!checked.ok) {
                return checked;
              }
            }
          }

          const revoked = await writeTransaction({
            db: context.db,
            run: async (tx) => {
              // The key first, then who owns what: a transfer to this key locks its row, so the two run one at a time.
              const revokedNow = await revokeKey({ keyId: input.keyId, tx });

              if (!revokedNow) {
                return (await hasKey({ keyId: input.keyId, tx })) ? ok() : nook({ code: accessErrorCodes.keyNotFound });
              }

              // One at a time: a transaction has one connection.
              for (const store of ownerStores) {
                const owned = await store.ownedBy({ db: tx, subject });

                if (owned.length > 0) {
                  return nook({ code: accessErrorCodes.ownerKey });
                }
              }

              return ok();
            }
          });

          return revoked.ok ? ok({ output: {} }) : revoked;
        }
      })
    },
    commands: keyCommands
  });
};
