import { type Nullable, nook, ok, createCommands, type ReadonlyList } from "@thresholdkit/utilities";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { accessPermissions } from "../authorization/permissions";
import { type ScopeAccess, checkRevoke, ruleErrors } from "../authorization/rules";
import { actionClasses } from "../composition/actionClasses";
import { type ActionContext, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedPrefix } from "../composition/reservedPrefixes";
import { createKey } from "../identity/keyFormat";
import { createKeySubject, type Subject } from "../identity/subject";
import { ownershipErrors } from "../ownership/defineOwnerStore";
import { type OwnerStores, withInstanceStore } from "../ownership/ownerStoreOf";
import { defineNameSchema } from "../shared/defineNameSchema";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { isSameScope, scopeKeyOf } from "../structure/scopeId";
import { accessErrors } from "./accessErrors";
import { scopeSchema } from "./answerSchemas";
import { insertBinding } from "./bindingStore";
import { hasKey, insertKey, listKeys, readKeyBindings, revokeKey } from "./keyStore";
import { revokeAndTakeOver } from "./revokeAndTakeOver";
import { writeGrant } from "./writeGrant";

const keyCommands = createCommands(reservedPrefix.keys, ["create", "list", "revoke"]);

// The width of the column.
const KEY_NAME_LENGTH = 100;

const createInput = z
  .strictObject({
    // UTC, and cut to milliseconds: Postgres rounds a finer fraction, which can reach a year of five digits that the list
    // cannot answer with. It has no year 0.
    expiresAt: z.iso
      .datetime()
      .regex(/^(?!0000)/)
      .transform((time) => new Date(time).toISOString())
      .optional()
      .meta({
        description: "When the key stops working, in UTC. Without it the key does not expire.",
        examples: ["2030-01-01T00:00:00Z"]
      }),
    name: defineNameSchema(KEY_NAME_LENGTH).meta({ description: "The name that the key is listed under." }),
    roleId: z.guid().meta({ description: "The role that the key gets at the scope of the request." })
  })
  .meta({ id: "CreateKeyRequest" });
// `key` is the plaintext. It is given here once and stored nowhere.
const createOutput = z
  .object({
    id: z.string().meta({ description: "The id of the key, which revoking it takes." }),
    key: z.string().meta({ description: "The secret of the key. No later answer has it.", examples: ["th_sk_EXAMPLE"] })
  })
  .meta({ id: "CreatedKey" });
const listInput = z.strictObject({});
const listedKey = z
  .object({
    createdAt: z.iso.datetime().meta({ description: "When the key was created." }),
    expiresAt: z.iso.datetime().nullable().meta({ description: "Null when the key does not expire." }),
    id: z.string().meta({ description: "The id of the key." }),
    lastFour: z.string().nullable().meta({ description: "The end of the secret, to tell keys apart, or null." }),
    name: z.string().meta({ description: "The name that the key was created with." }),
    revokedAt: z.iso.datetime().nullable().meta({ description: "Null while the key is not revoked." })
  })
  .meta({ id: "Key" });
const listOutput = z.object({ keys: z.array(listedKey) }).meta({ id: "KeyList" });
// In the database's spelling: the key is also compared as text, with the caller and with the subjects of bindings.
const revokeInput = z
  .strictObject({
    keyId: z.guid().toLowerCase().meta({ description: "The id of the key to revoke." }),
    takeOver: z
      .literal(true)
      .optional()
      .meta({
        description:
          "Also move every scope that the key owns to the instance owner. Only the instance owner may ask for it.",
        examples: [true]
      })
  })
  .meta({ id: "RevokeKeyRequest" });
const revokeOutput = z
  .object({
    transferred: z
      .array(scopeSchema)
      .meta({ description: "The scopes that moved to the instance owner, empty without `takeOver`." })
  })
  .meta({ id: "RevokedKey" });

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
    return nook({ code: ruleErrors.forbidden.code });
  }

  const bindings = await readKeyBindings({ db: context.db, subject });

  if (target.kind !== INSTANCE_KIND && !bindings.some(({ scope }) => isSameScope(scope, target))) {
    return nook({ code: accessErrors.keyNotFound.code });
  }

  const accessByScope = new Map<string, ScopeAccess>();

  // In turn on purpose, up to the first refusal: a key can be bound at hundreds of scopes, and asking about all of them
  // at once would fill the pool's queue ahead of every other request.
  for (const { permissions, scope } of bindings) {
    const name = scopeKeyOf(scope);
    const access = accessByScope.get(name) ?? (await context.accessAt(scope));

    if (!access?.permissions.has(accessPermissions.keysManage)) {
      return nook({ code: ruleErrors.forbidden.code });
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
  owners,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  owners: OwnerStores;
  scopeKinds: ReadonlyList<string>;
}) => {
  const ownerStores = Object.values(withInstanceStore(owners));

  return defineActions({
    actions: {
      create: defineAction({
        class: actionClasses.management,
        errors: [
          ruleErrors.escalation,
          ruleErrors.forbidden,
          ruleErrors.kindMismatch,
          accessErrors.conflict,
          accessErrors.expiryInPast,
          accessErrors.roleNotFound
        ],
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
                subject: createKeySubject(key.id),
                tx
              });

              return bound.ok ? ok({ id: key.id, key: plaintext }) : bound;
            }
          });

          return created.ok ? ok({ output: { id: created.id, key: created.key } }) : created;
        },
        summary: "Creates an API key with a role at a scope. Its secret is in this answer only."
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
        },
        summary: "Lists the API keys bound at a scope."
      }),
      revoke: defineAction({
        class: actionClasses.security,
        errors: [
          ruleErrors.escalation,
          ruleErrors.forbidden,
          accessErrors.keyNotFound,
          accessErrors.ownerKey,
          ownershipErrors.ownershipBusy
        ],
        input: revokeInput,
        output: revokeOutput,
        // Open, because every caller may revoke its own key. The rules for other keys are below.
        policy: { list: true },
        run: async ({ context, input }) => {
          const subject = createKeySubject(input.keyId);

          if (input.takeOver) {
            const { everything } = await context.visibility();

            // Asked again under the lock. Asking here keeps any other caller from taking that lock.
            if (!everything) {
              return nook({ code: ruleErrors.forbidden.code });
            }

            const taken = await revokeAndTakeOver({
              db: context.db,
              keyId: input.keyId,
              owners,
              principal: context.principal,
              scopeKinds
            });

            return taken.ok ? ok({ output: { transferred: taken.transferred } }) : taken;
          }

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
                return (await hasKey({ keyId: input.keyId, tx }))
                  ? ok()
                  : nook({ code: accessErrors.keyNotFound.code });
              }

              // One at a time: a transaction has one connection.
              for (const store of ownerStores) {
                const owned = await store.ownedBy({ db: tx, subjects: [subject] });

                if (owned.length > 0) {
                  return nook({ code: accessErrors.ownerKey.code });
                }
              }

              return ok();
            }
          });

          return revoked.ok ? ok({ output: { transferred: [] } }) : revoked;
        },
        summary: "Revokes an API key. Every caller may revoke its own, and the instance owner may take over its scopes."
      })
    },
    commands: keyCommands
  });
};
