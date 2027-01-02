import type { ReadonlyList } from "@thresholdkit/utilities";

import type { GrantDefinition } from "../catalog/grantDefinition";
import type { Structure } from "../structure/structure";

import { compareDefinition } from "../catalog/compareDefinition";
import { requestCatalog } from "../catalog/requestCatalog";
import { defineGrantReference, type GrantReference } from "./grantReference";
import { readSettings } from "./readSettings";
import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

// The names that the grants have at run time: a name written as a number, `{ 123: ... }`, is the text "123".
type GrantKey<Given extends Structure> = `${keyof Given["grants"] & (string | number)}`;

type NumberOf<Key extends string> = Key extends `${infer Name extends number}` ? Name : never;

type GrantOf<Given extends Structure, Key extends string> = Given["grants"][Extract<
  Key | NumberOf<Key>,
  keyof Given["grants"]
>];

export type Threshold<Given extends Structure> = Readonly<{
  grant: <Key extends GrantKey<Given>>(key: Key) => GrantReference<Key, GrantOf<Given, Key>>;
  /** The grants that the server has now, sorted by key, without those that this client cannot read. */
  grants: () => Promise<ReadonlyList<GrantDefinition>>;
}>;

// The overload carries the type of the grant: TypeScript cannot follow a name from its text back to a number.
function findGrant<Given extends Structure, Key extends string>(params: {
  structure: Given;
  key: Key;
}): GrantOf<Given, Key> | undefined;
function findGrant({ structure: { grants }, key }: { structure: Structure; key: string }) {
  // Own keys only: a name such as `toString` is not a grant for being on every object.
  return Object.hasOwn(grants, key) ? grants[key] : undefined;
}

export const createThreshold = <const Given extends Structure>({
  structure,
  ...given
}: {
  structure: Given;
  /** The origin of the server, with the path prefix that it is served under, if any. */
  host: string;
  key: string;
  /** Sent as `Threshold-Target`. */
  target?: string;
}): Threshold<Given> => {
  // Held here only, so that printing the client does not show the key.
  const settings = readSettings(given);

  return {
    grant: <Key extends GrantKey<Given>>(key: Key) => {
      const definition = findGrant({ key, structure });

      if (definition === undefined) {
        throw new ThresholdError({
          code: thresholdErrorCodes.unknownGrant,
          message: `The structure has no grant ${JSON.stringify(key)}.`
        });
      }

      return defineGrantReference({
        definition,
        key,
        read: async () => compareDefinition({ catalog: await requestCatalog(settings), expected: definition, key })
      });
    },
    grants: async () => {
      const { grants } = await requestCatalog(settings);

      // Sorted by code unit, so that the order does not depend on the locale of the machine.
      return grants
        .entries()
        .flatMap(([key, grant]) => (grant === null ? [] : [{ ...grant, key }]))
        .toArray()
        .toSorted((first, second) => (first.key < second.key ? -1 : 1));
    }
  };
};
